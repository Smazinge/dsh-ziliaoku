# -*- coding: utf-8 -*-
"""轻量品牌/主色识别：用 PIL+numpy 统计画面主色，按品牌色规则给候选。

不依赖任何模型、不需要下载、不做付费推理。
规则：蓝→住德，橙→世家，粉/品红→爱屿；证据不足标未知。
输出最后一行 JSON：{"brand":..., "color":..., "confidence":..., "reason":...}
"""
import argparse
import json
import sys

import numpy as np
from PIL import Image

# 品牌色参考（HSV 色相范围：H 0-360）
BRAND_COLORS = {
    '住德': {'name': '蓝色', 'hue': 210, 'tol': 40},
    '世家': {'name': '橙色', 'hue': 25, 'tol': 25},
    '爱屿': {'name': '紫色', 'hue': 330, 'tol': 35},  # 粉/品红归入紫色系（与面板色类白名单一致）
}


def rgb_to_hsv(rgb):
    rgb = rgb.astype(np.float32) / 255.0
    mx = rgb.max(axis=-1)
    mn = rgb.min(axis=-1)
    diff = mx - mn
    h = np.zeros_like(mx)
    mask = diff > 1e-6
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    idx = mask & (mx == r)
    h[idx] = ((g[idx] - b[idx]) / diff[idx]) % 6
    idx = mask & (mx == g)
    h[idx] = (b[idx] - r[idx]) / diff[idx] + 2
    idx = mask & (mx == b)
    h[idx] = (r[idx] - g[idx]) / diff[idx] + 4
    h = h * 60
    s = np.where(mx > 0, diff / np.maximum(mx, 1e-6), 0)
    return h, s, mx


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--image', required=True)
    ap.add_argument('--prompt', default='')
    args = ap.parse_args()
    try:
        img = Image.open(args.image).convert('RGB')
        img.thumbnail((128, 128))
        arr = np.asarray(img, dtype=np.uint8)
        h, s, v = rgb_to_hsv(arr)
        # 只统计有色、非暗、非近白像素
        keep = (s > 0.25) & (v > 0.20) & (v < 0.98)
        if keep.sum() < 1:
            print(json.dumps({'brand': '未知', 'color': '未知', 'confidence': 0.1,
                              'reason': '画面几乎没有明显彩色，无法按品牌色判断'}, ensure_ascii=False))
            return 0
        hues = h[keep]
        scores = {}
        for brand, rule in BRAND_COLORS.items():
            target = rule['hue']
            diff = np.abs((hues - target + 180) % 360 - 180)
            scores[brand] = float((diff <= rule['tol']).mean())
        ranked = sorted(scores.items(), key=lambda x: x[1], reverse=True)
        top_brand, top_score = ranked[0]
        second = ranked[1][1]
        if top_score < 0.12 or top_score - second < 0.05:
            print(json.dumps({'brand': '未知', 'color': '未知', 'confidence': round(min(0.3, top_score), 2),
                              'reason': '颜色弱线索不足：主色不明显或品牌色接近，需人工确认'}, ensure_ascii=False))
            return 0
        color_name = BRAND_COLORS[top_brand]['name']
        # 颜色规则是弱线索：历史上人物肤色曾被误判为世家橙（20 张爱屿图错判 6 张）。
        # 置信度上限压到 0.45，并在理由里明确提示必须人工确认。
        confidence = min(0.45, round(0.25 + (top_score - second) * 0.5, 2))
        print(json.dumps({'brand': top_brand, 'color': color_name, 'confidence': confidence,
                          'reason': f'仅颜色弱线索：{color_name}占 {top_score*100:.0f}%，次色 {second*100:.0f}%；人物肤色/背景可能误判，请人工确认',
                          'model': 'brand-color-rule'}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({'error': str(exc)}, ensure_ascii=False))
        return 1


if __name__ == '__main__':
    sys.exit(main())
