# -*- coding: utf-8 -*-
"""生成缩略图，供资料库面板网格使用。

面板网格一次要显示几十上百张卡片，直接读原图会卡死：
实测 555 张终版图共 3.7 GB，单张中位数 2.5 MB，最大 360 MB。

用法（宿主侧 spawn，单张）：
    python thumb.py --src <原图> --dst <缩略图> --size 360
输出一行 JSON：{"ok":true,"dst":...,"w":..,"h":..,"bytes":..}
"""
import argparse
import io
import json
import os
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--dst", required=True)
    ap.add_argument("--size", type=int, default=360)
    args = ap.parse_args()

    try:
        from PIL import Image
    except ImportError:
        print(json.dumps({"ok": False, "error": "Pillow 不可用"}))
        return

    try:
        im = Image.open(args.src)
        im.draft("RGB", (args.size * 2, args.size * 2))   # JPEG 快速降采样
        im = im.convert("RGB")
        w, h = im.size
        scale = min(args.size / max(w, 1), args.size / max(h, 1), 1.0)
        if scale < 1.0:
            im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
        os.makedirs(os.path.dirname(args.dst), exist_ok=True)
        tmp = args.dst + ".tmp"
        im.save(tmp, "JPEG", quality=82, optimize=True)
        os.replace(tmp, args.dst)
        print(json.dumps({
            "ok": True,
            "dst": args.dst,
            "w": im.size[0],
            "h": im.size[1],
            "bytes": os.path.getsize(args.dst),
        }, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)[:300]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
