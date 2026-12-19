# -*- coding: utf-8 -*-
"""画面终稿判定：按「画面指纹 + 时间链」判出每个主题每个品牌的终稿。

调用方式（宿主侧 spawn）：
    python visual-final.py --index <index.json> --out <visual.json>
输出 JSON：
    { generatedAt, algo, items: { path: {isFinal, topic, brand, realTime, ...} } }

判定口径（用户 2026-12-11 拍板）：
  1. 同一来源（所选工作区或本地文件夹）、同一主题、同一品牌下，
     只留时间最晚的那一张为终稿，其余为过程稿
  2. 时间优先取文件名内嵌的真实出图时间，文件名没有才用 mtime
     （实测 569 张里 453 张被拷贝过，mtime 不可信）
  3. 时间并列时，按版本号 → 目录 → 文件名 依次比较

不做画面相似度硬聚类：同一主题迭代后画面会全变（如大雪节气从初版到
模型绘LOGO版），靠画面相似度会把它们拆成多个"终稿"。画面指纹只作为
辅助字段输出（hash），供面板判重与「找相似」用。
"""
import argparse
import io
import json
import os
import re
import sys
from datetime import datetime

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")

IMG_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif")

# 文件名里的时间戳
P_DATE8 = re.compile(r"(?<!\d)(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)")
P_FULL = re.compile(r"(20\d{2})[-_]?(\d{2})[-_]?(\d{2})[-_](\d{4})")
P_MDHM = re.compile(r"(?<!\d)(\d{2})(\d{2})-(\d{4})(?!\d)")
P_TIME4 = re.compile(r"(?<!\d)\d{4}(?!\d)")

# 品牌前缀：品牌已单独作分组维度，不该留在主题键里
# 品牌前缀。允许前面带分隔符：
# `_过程稿_世家_门头` 剥掉「过程稿」后残留 `_世家_`，不带 ^[-_ ]* 就匹配不到，
# 会让同一套图被拆成「世家_…」和「…」两个主题。
BRAND_PREFIX = re.compile(r"^[-_ ]*(住德|世家|爱屿)[-_ ]*")

# 尺寸后缀：-864 / -1080 / -2160 这类导出规格，是同一张图的两个尺寸，
# 不该抢同一个终稿位。从主题键里剥掉，改成并列出图规格维度。
SIZE_SUFFIX = re.compile(r"[-_ ](\d{3,4})(?=$|[-_ ])")

# 末尾批次号：`门头_06`、`加盟政策向_09`、`-01`。
#
# 这是同一套提示词反复出图的**重试批次号**，不是作品编号 ——
# 2026-12-11 用户看截图后指出「这不是还是重复的么，以最后的生成和写入为主」。
# 不剥掉的话门头_06/08/10/11/12 各自成组，5 张全判终版。
#
# 品牌是独立分组维度，「世家…门头」与「住德…门头」仍分属两组，不会串。
# 只剥 1~3 位；4 位以上多是尺寸（交给 SIZE_SUFFIX）。
SEQ_SUFFIX = re.compile(r"[-_ ]\d{1,3}$")

# 版本与状态词（剥掉后才是主题）。注意不加 \b：中文后接字母时 \b 不成立。
NOISE = re.compile(
    r"[-_ ]*(定稿|终版|终稿|final|已交付|交付版|logo|LOGO|"
    r"最新素材重做|素材重做|重做|重制|提亮|模型绘|测试|试稿|备选|预览|未贴标|"
    r"ip垂臂|IP垂臂|垂臂|"
    # 阶段标记：「过程稿」是人工标的阶段，不是主题的一部分。
    # 不剥掉的话 `过程稿_X_门头_03_原图` 会自成主题，每张都当终稿。
    r"过程稿|过程|_原图|原图|"
    r"v\d{1,2}|V\d{1,2}|第\d+版|"
    r"\d{3,4}x\d{3,4}|4K|8K)"
)

# 废稿：硬伤版（错字、占位、说明稿）不进归档，无论时间早晚都不是终稿
#
# 2026-12-11 追加两类（用户明确要求）：
#   过程稿 / 原图 —— 人工标的阶段文件，属于未完成稿，不该出现在终版视图
#   总览 / 合集 / 拼图 / 预览 —— 把多张成品拼成一张的索引图，不是作品本身，后期可删
SCRAP = re.compile(
    r"(_废稿|废稿|_作废|作废|错字|占位|说明稿|TEST_|_test_|演练|"
    r"过程稿|"
    r"总览|合集|拼图|汇总|校对图|"
    r"[-_]预览|\.抓拍预览)"
)

# 生成中间件：不是交付物，无论时间早晚都不是终稿
#   direct-N / qa-* / background / face / pose / proof / logo-visible-reference
#   _试验-* 是版式试验稿
INTERMEDIATE = re.compile(
    r"(^direct-\d+$|^qa-|^background$|^face$|^pose$|^proof$|"
    r"^logo-visible-reference$|^_试验|^_v\d+头部特写$|"
    # AB 对比图 / 多方案对照，属于拼图，不是单独作品
    r"对比预览$|对照预览$|-对比$|-对照$|对比图$)",
    re.I)

P_VERSION = re.compile(r"[-_ ]?[vV](\d{1,2})(?![0-9])")

# 画面指纹：16x16 差值哈希 = 256 bit
HASH_SIZE = 16
# 判定「画面几乎相同」的阈值。实测：
#   同图只差 LOGO 贴标 → 距离 0~4
#   同主题改版（构图变了）→ 距离 40+
# 取 12 作为分界，留足余量又不误合并改版。
DUP_THRESH = 12


def dhash(path, size=HASH_SIZE):
    """差值哈希，用于判「画面是否几乎相同」。读不到图返回 None。"""
    try:
        from PIL import Image
        import numpy as np
        im = Image.open(path)
        im.draft("L", (size * 8, size * 8))
        im = im.convert("L").resize((size + 1, size), Image.Resampling.LANCZOS)
        a = np.asarray(im, dtype=np.int16)
        return (a[:, 1:] > a[:, :-1]).flatten()
    except Exception:
        return None


def hamming(a, b):
    import numpy as np
    return int(np.count_nonzero(a != b))


def parse_name_time(fname, fallback_year=2026):
    """从文件名取真实出图时间。

    形态：住德-大雪节气-模型绘LOGO-V2-20261207-1207-1820.png
          20261207 = 日期，1207 = 月日冗余，1820 = 真实时刻 → 取最后一组时刻
    无年份：感恩节-住德-v13-1126-0921.png → 2026-11-26 09:21
    """
    s = os.path.splitext(fname)[0]
    date = None
    m8 = P_DATE8.search(s)
    if m8:
        date = (int(m8.group(1)), int(m8.group(2)), int(m8.group(3)))
    else:
        msep = re.search(r"(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})", s)
        if msep:
            date = (int(msep.group(1)), int(msep.group(2)), int(msep.group(3)))
        else:
            m4 = re.search(r"(?<!\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)", s)
            if m4:
                date = (fallback_year, int(m4.group(1)), int(m4.group(2)))
    times = re.findall(r"(?<!\d)([01]\d|2[0-3])([0-5]\d)(?!\d)", s)
    if date and times:
        hh, mm = times[-1]
        try:
            return datetime(date[0], date[1], date[2], int(hh), int(mm))
        except ValueError:
            return None
    return None


def topic_of(fname):
    """主题键：去时间戳、去品牌前缀、去版本与状态词后的主干。"""
    s = os.path.splitext(fname)[0]
    s = P_DATE8.sub("", s)
    s = P_FULL.sub("", s)
    s = P_MDHM.sub("", s)
    s = P_TIME4.sub("", s)
    s = BRAND_PREFIX.sub("", s)
    # 循环里反复剥「噪声词 + 品牌前缀」：
    # `_过程稿_世家_门头_03_原图` 开头是「过程稿」，品牌词不在最前面，
    # 只在入口剥一次 BRAND_PREFIX 会漏掉它 —— 剥完「过程稿」后 `世家_` 才露出来，
    # 结果同一套图被拆成「世家_随时都能上手_门头」和「随时都能上手_门头」两组。
    prev = None
    while prev != s:
        prev = s
        s = NOISE.sub("", s)
        s = BRAND_PREFIX.sub("", s)
    # 剥末尾批次号：门头_06 / 加盟政策向_09 → 门头 / 加盟政策向
    s = SEQ_SUFFIX.sub("", s)
    # 剥尺寸后缀：培训海报-864 → 培训海报
    s = SIZE_SUFFIX.sub("", s)
    s = re.sub(r"[-_ ]{2,}", "-", s).strip("-_ ")
    return s.lower()


# 备份/旧版标记：画面相同、时间也相同时，这些应让位于正版
BACKUP_MARK = re.compile(r"(备份|_旧_|^旧_|旧版|old|bak|copy|副本)", re.I)


def version_of(fname):
    """版本号，没有则为 0。时间并列时用来定先后。"""
    m = P_VERSION.search(os.path.splitext(fname)[0])
    return int(m.group(1)) if m else 0


def rank_of(fname):
    """同组排序的末位权重：备份/旧版排前面（更不可能成为终稿）。"""
    return 0 if BACKUP_MARK.search(fname) else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--index", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    with open(args.index, encoding="utf-8") as f:
        idx = json.load(f)
    items = idx.get("items", [])

    recs = []
    for it in items:
        if it.get("ext", "").lower() not in IMG_EXT:
            continue
        p = it["path"]
        try:
            mt = datetime.fromtimestamp(os.stat(p).st_mtime)
        except OSError:
            mt = datetime.min
        name_t = parse_name_time(it.get("file", ""))
        recs.append({
            "path": p,
            "file": it.get("file", ""),
            "workspace": it.get("workspace", "") or "",
            "scope": it.get("sourceFolderId") or it.get("workspace") or "",
            "brand": it.get("brand", "") or "其他",
            "topic": topic_of(it.get("file", "")),
            "version": version_of(it.get("file", "")),
            "realTime": (name_t or mt).isoformat(),
            "timeFrom": "filename" if name_t else "mtime",
            "hash": dhash(p),
        })

    # ---- 分组：同来源 + 同主题 或 同画面，都算一组 ----
    #
    # 两条边合并成连通分量，每组只留时间最晚的一张：
    #   边 A「同来源 + 同品牌 + 同主题」：处理同一主题的版本迭代（画面可能全变）
    #   边 B「同来源 + 同品牌 + 画面几乎相同」：处理主题键被修饰词拆开、
    #        但画面其实一样的副本（如 -新LOGO / -旧LOGO备份 / 无后缀）
    #
    # 只用边 A 会漏掉「画面一样但主题名不同」的重复；
    # 只用边 B 会把同主题改版后的不同画面各算一张终稿。
    # 来源必须参与分组，否则不同工作区里的同名同主题图会互相顶掉终稿。
    parent = {r["path"]: r["path"] for r in recs}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    # 边 A：同来源 + 同品牌 + 同主题
    by_key = {}
    for r in recs:
        k = (r["scope"], r["brand"], r["topic"])
        if k in by_key:
            union(by_key[k], r["path"])
        else:
            by_key[k] = r["path"]

    # 边 B：同来源同品牌内画面几乎相同（dhash 距离 <= DUP_THRESH）
    by_brand = {}
    for r in recs:
        by_brand.setdefault((r["scope"], r["brand"]), []).append(r)
    dup_pairs = 0
    for brand, lst in by_brand.items():
        n = len(lst)
        for i in range(n):
            hi = lst[i].get("hash")
            if hi is None:
                continue
            for j in range(i + 1, n):
                hj = lst[j].get("hash")
                if hj is None:
                    continue
                if hamming(hi, hj) <= DUP_THRESH:
                    union(lst[i]["path"], lst[j]["path"])
                    dup_pairs += 1
    if dup_pairs:
        print(f"  画面去重：{dup_pairs} 对画面几乎相同的图已归为一组")

    groups = {}
    for r in recs:
        groups.setdefault(find(r["path"]), []).append(r)
    print(f"归并到 {len(groups)} 组（同主题或同画面）")

    out = {}
    finals = 0
    scraps = 0
    for _root, members in groups.items():
        # 一组可能跨主题（画面相同但名字不同），品牌与主题取组内最晚那张的
        # 排序键：时间 → 正版优先（备份/旧版靠前）→ 版本号 → 目录 → 文件名
        members.sort(key=lambda r: (
            r["realTime"], rank_of(r["file"]), r["version"],
            os.path.dirname(r["path"]), r["file"],
        ))
        # 废稿（硬伤版/占位稿）与生成中间件永远不是终稿，先从候选里剔除
        usable = [r for r in members
                  if not SCRAP.search(r["file"]) and not INTERMEDIATE.search(os.path.splitext(r["file"])[0])]
        scraps += len(members) - len(usable)
        last = usable[-1] if usable else None
        rep = last if last else members[-1]
        brand, tp = rep["brand"], rep["topic"]
        for r in members:
            is_final = bool(last) and r["path"] == last["path"]
            if is_final:
                finals += 1
            base = os.path.splitext(r["file"])[0]
            out[r["path"]] = {
                "brand": r["brand"],
                "workspace": r["workspace"],
                "scope": r["scope"],
                "topic": r["topic"],
                "groupTopic": tp,
                "topicSize": len(members),
                "isFinal": is_final,
                "isScrap": bool(SCRAP.search(r["file"]) or INTERMEDIATE.search(base)),
                "realTime": r["realTime"],
                "timeFrom": r["timeFrom"],
                "version": r["version"],
            }

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({
            "generatedAt": datetime.now().isoformat(),
            "algo": "workspace+topic+brand+latest-wins",
            "images": len(out),
            "finals": finals,
            "items": out,
        }, f, ensure_ascii=False, indent=1)
    os.replace(tmp, args.out)

    print(json.dumps({
        "ok": True,
        "images": len(out),
        "finals": finals,
        "drafts": len(out) - finals,
        "scraps": scraps,
        "groups": len(groups),
        "out": args.out,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
