# -*- coding: utf-8 -*-
"""PP-OCRv4 移动版 ONNX 文字识别 → 品牌/类别候选。

只用 CPU，不依赖 torch/transformers。模型默认用 rapidocr_onnxruntime 随包模型，
也可通过 --model-dir 指到插件 models/rapidocr-ppocrv4 下的 det/rec onnx。

输出最后一行 JSON：
  {"brand":"住德|世家|爱屿|未知","color":"未知","category":"招聘海报|...",
   "confidence":0.0-1.0,"reason":"...","text":"OCR 摘录","engine":"ocr"}
"""
import argparse
import json
import os
import re
import sys


def add_runtime(runtime_dir):
    if runtime_dir and os.path.isdir(runtime_dir) and runtime_dir not in sys.path:
        sys.path.insert(0, runtime_dir)


def keyword_counts(text):
    """从 OCR 文本里识别品牌/类别候选。品牌取出现次数最多且唯一领先的。"""
    compact = re.sub(r"\s+", "", text or "")
    brands = {
        "住德": ["住德", "小住", "小德"],
        "世家": ["世家", "小家家"],
        "爱屿": ["爱屿", "心屿", "小屿", "小锁", "小鹊", "屿儿", "屿灯", "鹿屿", "绒心"],
    }
    brand_hits = {}
    for brand, words in brands.items():
        hits = sum(compact.count(word) for word in words)
        if hits:
            brand_hits[brand] = hits
    brand = "未知"
    if brand_hits:
        ranked = sorted(brand_hits.items(), key=lambda item: item[1], reverse=True)
        if len(ranked) == 1 or ranked[0][1] > ranked[1][1]:
            brand = ranked[0][0]

    # 顺序从具体到宽泛；命中即作为类别候选。
    category_rules = [
        ("加盟海报", r"加盟"),
        ("招聘海报", r"招聘|诚聘|急聘|招人|寻找合伙人|加入我们"),
        ("五虎榜单", r"五虎"),
        ("主管榜单", r"主管榜|主管团队|主管评选"),
        ("获客海报", r"获客"),
        ("签约海报", r"签约"),
        ("节日节气", r"节气|立春|雨水|惊蛰|春分|清明|谷雨|立夏|小满|芒种|夏至|小暑|大暑|立秋|处暑|白露|秋分|寒露|霜降|立冬|小雪|大雪|冬至|小寒|大寒|春节|端午|中秋|国庆|元旦|新年|圣诞|感恩节"),
        ("活动海报", r"活动|报名|沙龙|讲座|抽奖|福利|回馈|周年|年会|峰会|培训"),
        ("日常海报", r"日常海报|日常分享|早安|晚安|节气问候"),
        ("GIF动图", r"动图|GIF"),
        ("公众号", r"公众号"),
        ("采访脚本", r"采访"),
        ("日精进", r"日精进"),
        ("月报", r"月报"),
        ("早报", r"早报"),
        ("转发语", r"转发语"),
    ]
    category = "未知"
    for label, pattern in category_rules:
        if re.search(pattern, compact, re.IGNORECASE):
            category = label
            break
    return brand, category, brand_hits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--image", required=True)
    ap.add_argument("--runtime", default="")
    ap.add_argument("--model-dir", default="")
    ap.add_argument("--max-side", type=int, default=1600)
    args = ap.parse_args()

    add_runtime(args.runtime)
    try:
        from rapidocr_onnxruntime import RapidOCR
    except Exception as exc:
        print(json.dumps({"error": "OCR 运行时不可用：" + str(exc)}, ensure_ascii=False))
        return 1

    kwargs = {"use_cls": False, "max_side_len": args.max_side, "intra_op_num_threads": 2, "inter_op_num_threads": 1}
    model_dir = args.model_dir
    if model_dir:
        det = os.path.join(model_dir, "ch_PP-OCRv4_det_infer.onnx")
        rec = os.path.join(model_dir, "ch_PP-OCRv4_rec_infer.onnx")
        if os.path.isfile(det) and os.path.isfile(rec):
            kwargs["det_model_path"] = det
            kwargs["rec_model_path"] = rec
    try:
        engine = RapidOCR(**kwargs)
        result, _elapse = engine(args.image)
    except Exception as exc:
        print(json.dumps({"error": "OCR 识别失败：" + str(exc)}, ensure_ascii=False))
        return 1

    lines = []
    if result:
        for item in result:
            try:
                lines.append({"text": str(item[1]), "score": float(item[2])})
            except Exception:
                continue
    text = "\n".join(row["text"] for row in lines)
    brand, category, brand_hits = keyword_counts(text)
    scores = [row["score"] for row in lines if row["score"] > 0]
    mean_score = sum(scores) / len(scores) if scores else 0.0

    if brand != "未知" and category != "未知":
        confidence = min(0.95, round(0.55 + mean_score * 0.3, 2))
    elif brand != "未知" or category != "未知":
        confidence = min(0.85, round(0.4 + mean_score * 0.3, 2))
    else:
        confidence = 0.15

    reason_parts = []
    if brand != "未知":
        reason_parts.append(f"OCR 命中品牌关键词（{brand}，{brand_hits[brand]} 次）")
    if category != "未知":
        reason_parts.append(f"OCR 命中类别关键词（{category}）")
    if not reason_parts:
        reason_parts.append("OCR 未识别到可匹配的品牌/类别关键词")
    if lines:
        reason_parts.append("摘录：" + " / ".join(row["text"] for row in lines[:6])[:160])
    print(json.dumps({
        "brand": brand,
        "color": "未知",
        "category": category,
        "confidence": confidence,
        "reason": "；".join(reason_parts)[:300],
        "text": text[:500],
        "engine": "ocr",
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
