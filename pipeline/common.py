"""パイプライン共通の設定とユーティリティ。"""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
MANUAL = ROOT / "data" / "manual"
SYNTHETIC = ROOT / "data" / "synthetic"
CONFIG = ROOT / "config"
OUT = ROOT / "apps" / "web" / "public" / "data"
DOCS = ROOT / "docs"

USER_AGENT = "kawasaki-industry-dashboard-pipeline/0.1"

# 川崎市7区の市区町村コード
WARDS = {
    "14131": "川崎区", "14132": "幸区", "14133": "中原区", "14134": "高津区",
    "14135": "多摩区", "14136": "宮前区", "14137": "麻生区",
}

TODAY = dt.date.today().isoformat()


def load_env() -> dict[str, str]:
    """.env を読む。キーはパイプラインだけが使い、出力物には書かない。"""
    env: dict[str, str] = {}
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    for k in ("ESTAT_APP_ID", "GBIZINFO_API_TOKEN", "HOUJIN_BANGOU_APP_ID", "EDINET_API_KEY"):
        if os.environ.get(k):
            env[k] = os.environ[k]
    return {k: v for k, v in env.items() if v}


def write_json(path: Path, obj, *, compact: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":") if compact else None, indent=None if compact else 2)
    path.write_text(text, encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))
