# -*- coding: utf-8 -*-
"""隔离验证：终版按所选工作区各自取最后一版，废稿不抢占。"""
import base64
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE.parent / "scripts" / "visual-final.py"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8"
    "/x8AAwMCAO+jRZkAAAAASUVORK5CYII="
)


def check(name, ok, extra=None):
    if not ok:
        raise AssertionError(f"{name}: {extra}")
    print("  PASS", name)


with tempfile.TemporaryDirectory(prefix="ziliao-final-version-") as td:
    root = Path(td)
    workspace_a = root / "space" / "爱屿活动海报"
    workspace_b = root / "space" / "爱屿日常海报"
    workspace_a.mkdir(parents=True)
    workspace_b.mkdir(parents=True)
    files = [
        (workspace_a, "cross-a-old", "同提示词-门头", "住德", "20261201-0900", None),
        (workspace_a, "cross-a-new", "同提示词-门头", "住德", "20261201-1000", None),
        (workspace_a, "cross-b-old", "同提示词-门头", "世家", "20261201-0910", None),
        (workspace_a, "cross-b-new", "同提示词-门头", "世家", "20261201-1010", None),
        (workspace_a, "scrap", "同提示词-门头", "住德", "20261201-1100-废稿", None),
        (workspace_b, "other-source", "同提示词-门头", "住德", "20261201-0930", None),
        (workspace_a, "same-color-blue-old", "同标题蓝色版", "住德", "20261201-0830", None),
        (workspace_a, "same-color-blue-new", "同标题蓝色版", "住德", "20261201-1030", None),
        (workspace_a, "same-color-orange-old", "同标题橙色版", "世家", "20261201-0840", None),
        (workspace_a, "same-color-orange-new", "同标题橙色版", "世家", "20261201-1040", None),
    ]
    items = []
    for folder, stem, title, brand, suffix, folder_id in files:
        name = f"{stem}-{suffix}.png"
        path = folder / name
        path.write_bytes(PNG)
        item = {
            "path": str(path).replace("\\", "/"),
            "file": name,
            "title": title,
            "brand": brand,
            "brandSource": "filename",
            "workspace": "爱屿活动海报" if folder == workspace_a else "爱屿日常海报",
            "ext": ".png",
            "isDraft": False,
        }
        if folder_id:
            item["sourceFolderId"] = folder_id
        items.append(item)
    index = root / "index.json"
    out = root / "visual.json"
    index.write_text(json.dumps({"items": items}, ensure_ascii=False), encoding="utf-8")
    done = subprocess.run(
        [sys.executable, str(SCRIPT), "--index", str(index), "--out", str(out)],
        capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    check("visual script succeeds", done.returncode == 0, done.stderr or done.stdout)
    visual = json.loads(out.read_text(encoding="utf-8"))
    by_path = visual["items"]
    finals = [p for p, v in by_path.items() if v["isFinal"]]
    check("same-title same-brand latest finals + other source and color groups each yield one", len(finals) == 5, finals)
    check("住德 title group keeps latest blue-side record", any(p.endswith("cross-a-new-20261201-1000.png") and by_path[p]["isFinal"] for p in finals), finals)
    check("世家 title group keeps latest orange-side record separately", any(p.endswith("cross-b-new-20261201-1010.png") and by_path[p]["isFinal"] for p in finals), finals)
    check("older same-brand versions are drafts", not by_path[next(p for p in by_path if p.endswith("cross-a-old-20261201-0900.png"))]["isFinal"] and not by_path[next(p for p in by_path if p.endswith("cross-b-old-20261201-0910.png"))]["isFinal"], finals)
    check("blue and orange title groups both retain their latest", all(by_path[next(p for p in by_path if p.endswith(stem + suffix + ".png"))]["isFinal"] for stem, suffix in [("same-color-blue-new", "-20261201-1030"), ("same-color-orange-new", "-20261201-1040")]), finals)
    check("scrap does not become final", not any(by_path[p]["isFinal"] for p in finals if "废稿" in p), finals)
    check("different workspace keeps its own final", any(p.endswith("other-source-20261201-0930.png") and by_path[p]["isFinal"] for p in finals), finals)
    check("workspace scope stored in result", all(by_path[p].get("workspace") and by_path[p].get("scope") for p in finals), finals)
    check("brand/source identity preserved in visual result", all(by_path[p].get("brandSource") == "filename" and by_path[p].get("brand") in ("住德", "世家") for p in finals), finals)
    check("algo includes scope and display title", visual["algo"] == "source+brand+title+latest-wins", visual["algo"])
    print("RESULT final-version: 11 assertions passed")
    print("CLEANUP temporary fixture removed; production index untouched")
