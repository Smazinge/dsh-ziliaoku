# -*- coding: utf-8 -*-
"""生成缩略图，供资料库面板网格使用。

面板网格一次要显示几十上百张卡片，直接读原图会卡死：
实测 555 张终版图共 3.7 GB，单张中位数 2.5 MB，最大 360 MB。

两种用法：
  单张（宿主按需）： python thumb.py --src <原图> --dst <缩略图> --size 360
  批量（首屏预热）： python thumb.py --batch < jobs.json
      jobs.json 是 [{"src":..,"dst":..,"size":360}, ...]
      输出单行 JSON：[{"ok":true,"dst":..,"w":..,"h":..,"bytes":..}, ...]

批量把 N 次 Python 启动（每次约 120ms）摊成 1 次，是首屏提速的关键。
"""
import argparse
import io
import json
import os
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")


def one(src, dst, size):
    from PIL import Image
    im = Image.open(src)
    im.draft("RGB", (size * 2, size * 2))   # JPEG 快速降采样
    im = im.convert("RGB")
    w, h = im.size
    scale = min(size / max(w, 1), size / max(h, 1), 1.0)
    if scale < 1.0:
        im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
    parent = os.path.dirname(dst)
    if parent:
        os.makedirs(parent, exist_ok=True)
    tmp = dst + ".tmp"
    im.save(tmp, "JPEG", quality=82, optimize=True)
    os.replace(tmp, dst)
    return {"ok": True, "dst": dst, "w": im.size[0], "h": im.size[1], "bytes": os.path.getsize(dst)}


def single(args):
    try:
        print(json.dumps(one(args.src, args.dst, args.size), ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)[:300]}, ensure_ascii=False))


def batch(args):
    try:
        with open(args.batch, "r", encoding="utf-8-sig") as f:
            jobs = json.load(f)
        if isinstance(jobs, dict):
            jobs = [jobs]
    except Exception as e:
        print(json.dumps([{"ok": False, "error": "读取任务失败：" + str(e)[:200]}]))
        return
    results = []
    for job in jobs:
        try:
            results.append(one(job["src"], job["dst"], int(job.get("size", 360))))
        except Exception as e:
            results.append({"ok": False, "error": str(e)[:300]})
    print(json.dumps(results, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src")
    ap.add_argument("--dst")
    ap.add_argument("--size", type=int, default=360)
    ap.add_argument("--batch")
    args = ap.parse_args()
    if args.batch:
        batch(args)
    elif args.src and args.dst:
        single(args)
    else:
        print(json.dumps({"ok": False, "error": "需要 --src/--dst 或 --batch"}))


if __name__ == "__main__":
    main()
