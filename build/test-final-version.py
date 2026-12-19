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
        (workspace_a, "爱屿-门头-20261201-0900.png", "爱屿活动海报", None),
        (workspace_a, "爱屿-门头-20261201-1000.png", "爱屿活动海报", None),
        (workspace_a, "爱屿-门头-20261201-1100-废稿.png", "爱屿活动海报", None),
        (workspace_b, "爱屿-门头-20261201-0930.png", "爱屿日常海报", None),
    ]
    items = []
    for folder, name, workspace, folder_id in files:
        path = folder / name
        path.write_bytes(PNG)
        item = {
            "path": str(path).replace("\\", "/"),
            "file": name,
            "brand": "爱屿",
            "workspace": workspace,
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
    check("one final per workspace", len(finals) == 2, finals)
    check("latest version wins inside selected workspace", any(p.endswith("爱屿-门头-20261201-1000.png") and by_path[p]["isFinal"] for p in finals), finals)
    check("older version in same workspace is draft", not any(by_path[p]["isFinal"] for p in finals if p.endswith("爱屿-门头-20261201-0900.png")), finals)
    check("scrap does not become final", not any(by_path[p]["isFinal"] for p in finals if "废稿" in p), finals)
    check("different workspace keeps its own final", any(p.endswith("爱屿-门头-20261201-0930.png") and by_path[p]["isFinal"] for p in finals), finals)
    check("workspace scope stored in result", all(by_path[p].get("workspace") and by_path[p].get("scope") for p in finals), finals)
    check("algo includes workspace scope", visual["algo"] == "workspace+topic+brand+latest-wins", visual["algo"])
    print("RESULT final-version: 8 assertions passed")
    print("CLEANUP temporary fixture removed; production index untouched")
