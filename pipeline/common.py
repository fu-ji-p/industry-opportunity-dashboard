"""パイプライン共通の設定とユーティリティ。"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
MANUAL = ROOT / "data" / "manual"
SYNTHETIC = ROOT / "data" / "synthetic"
CONFIG = ROOT / "config"
OUT = ROOT / "apps" / "web" / "public" / "data"
DOCS = ROOT / "docs"

USER_AGENT = "industry-dashboard-pipeline/0.2"


@dataclass(frozen=True)
class Region:
    """対象地域(config/regions.yaml の1件)。"""
    id: str
    name: str
    local_label: str          # 「市内」「区内」
    pref_code: str
    pref_name: str
    city_code: str            # 地域全体の市区町村コード
    address_city: str         # 住所で区名の前に付く市名(特別区は空)
    wards: dict               # 市区町村コード → 区名
    bounds: list
    surrounding: str
    zones_redistributable: bool
    zones_note: str

    @property
    def ward_names(self) -> list[str]:
        return list(self.wards.values())

    def ward_of_city(self, city: str) -> str | None:
        """市区町村名(「川崎市川崎区」「大田区」)→ 区名。地域外なら None。"""
        for w in self.wards.values():
            if city == self.address_city + w:
                return w
        return None

    def split_address(self, address: str) -> tuple[str | None, str]:
        """正規化済みの住所 →(区名, 区より後ろ)。地域外なら (None, 元の文字列)。"""
        alt = "|".join(map(re.escape, self.wards.values()))
        if self.address_city:
            m = re.search(rf"{re.escape(self.address_city)}({alt})(.*)$", address)
        else:  # 特別区は「東京都大田区…」の形だけを受け付ける(他の住所の途中に区名が出ても拾わない)
            m = re.match(rf"^(?:{re.escape(self.pref_name)})?({alt})(.*)$", address)
        return (m.group(1), m.group(2)) if m else (None, address)

    def public(self) -> dict:
        """画面に渡す項目。"""
        return {"id": self.id, "name": self.name, "local_label": self.local_label, "wards": self.ward_names,
                "bounds": self.bounds, "surrounding": self.surrounding}


@lru_cache
def load_regions() -> tuple[Region, ...]:
    import yaml
    rows = yaml.safe_load((CONFIG / "regions.yaml").read_text(encoding="utf-8"))["regions"]
    return tuple(Region(**{**r, "wards": {str(k): v for k, v in r["wards"].items()}}) for r in rows)


def region(region_id: str) -> Region:
    for r in load_regions():
        if r.id == region_id:
            return r
    raise KeyError(f"config/regions.yaml に無い地域: {region_id}")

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
