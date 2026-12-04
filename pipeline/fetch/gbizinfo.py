"""gBizINFO REST API v2。トークンは .env の GBIZINFO_API_TOKEN。

呼び出しは1秒に1回以下に抑え、結果を data/raw/gbizinfo/ にキャッシュする(9章 手順2)。
"""
from __future__ import annotations

import json
import time

import requests

from pipeline.common import RAW, USER_AGENT, load_env

BASE = "https://api.info.gbiz.go.jp/hojin/v2/hojin"
CACHE = RAW / "gbizinfo"
_last = 0.0


def _get(path: str, params: dict | None = None) -> dict:
    global _last
    token = load_env().get("GBIZINFO_API_TOKEN")
    if not token:
        raise RuntimeError("GBIZINFO_API_TOKEN が .env に無い")
    wait = 1.05 - (time.time() - _last)
    if wait > 0:
        time.sleep(wait)
    r = requests.get(BASE + path, params=params, headers={"X-hojinInfo-api-token": token, "Accept": "application/json", "User-Agent": USER_AGENT}, timeout=60)
    _last = time.time()
    if r.status_code == 404:
        return {"hojin-infos": []}
    r.raise_for_status()
    return r.json()


def search(prefecture: str, city: str, page: int = 1, limit: int = 5000, **extra) -> list[dict]:
    """所在地で法人を検索する。city は市区町村コードの下3桁(川崎区は 131)。"""
    return _get("", {"prefecture": prefecture, "city": city, "page": page, "limit": limit, **extra}).get("hojin-infos", [])


def detail(corporate_number: str, kind: str = "", force: bool = False) -> dict | None:
    """法人1件の情報。kind は '', 'certification', 'subsidy', 'patent', 'procurement', 'workplace', 'corporation' など。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"{corporate_number}{'_' + kind if kind else ''}.json"
    if f.exists() and not force:
        return json.loads(f.read_text(encoding="utf-8"))
    infos = _get(f"/{corporate_number}" + (f"/{kind}" if kind else "")).get("hojin-infos", [])
    d = infos[0] if infos else None
    f.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    return d
