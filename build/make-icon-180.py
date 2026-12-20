#!/usr/bin/env python3
"""把 icon.svg 画成市场收录要用的位图小图标 assets/icon-180.png。

市场条目只收 GitHub 托管的位图（.png/.jpg/.jpeg/.webp），SVG 会被拒，
所以这里按 icon.svg 的几何用 Pillow 重画一张 180×180 的 PNG。
不引第三方依赖，只用 Pillow。
"""
import os
from PIL import Image, ImageDraw

SIZE = 180
VIEWBOX = 64.0
SCALE = SIZE / VIEWBOX
COLOR = (59, 110, 246, 255)  # #3b6ef6

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, 'assets', 'icon-180.png')


def s(value):
    return value * SCALE


def main():
    image = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    # 圆角矩形边框（SVG: rect x=6 y=12 w=52 h=40 rx=9, stroke-width=4）
    draw.rounded_rectangle(
        [s(6), s(12), s(58), s(52)],
        radius=s(9),
        outline=COLOR,
        width=max(1, round(s(4))),
    )

    # 实心圆（SVG: circle cx=23 cy=26 r=5）
    draw.ellipse([s(18), s(21), s(28), s(31)], fill=COLOR)

    # 折线（SVG: M10 44 l13-12 10 9 9-8 12 11, stroke-width=4, round join）
    points = [(s(10), s(44)), (s(23), s(32)), (s(33), s(41)), (s(42), s(33)), (s(54), s(44))]
    draw.line(points, fill=COLOR, width=max(1, round(s(4))), joint='curve')
    for x, y in (points[0], points[-1]):
        r = s(2)
        draw.ellipse([x - r, y - r, x + r, y + r], fill=COLOR)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    image.save(OUT, 'PNG')
    print('wrote', OUT, image.size)


if __name__ == '__main__':
    main()
