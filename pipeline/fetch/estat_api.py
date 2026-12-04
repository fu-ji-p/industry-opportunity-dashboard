"""e-Stat API(統計表の取得)。アプリケーションIDは .env の ESTAT_APP_ID。

取得結果は data/raw/estat/ にキャッシュする。
"""
from __future__ import annotations

import json
import time

import pandas as pd
import requests

from pipeline.common import RAW, USER_AGENT, load_env

BASE = "https://api.e-stat.go.jp/rest/3.0/app/json/"
CACHE = RAW / "estat"

# 令和3年経済センサス‐活動調査 事業所に関する集計 産業横断的集計
TABLE_ESTABLISHMENTS = "0004005687"  # 9-1A 産業(小分類)別全事業所数－全国、都道府県、市区町村
TABLE_EMPLOYEES = "0004005688"       # 9-1B 産業(小分類)別従業者数－全国、都道府県、市区町村


def areas_of(region) -> list[str]:
    """全国、地域全体、区(地域全体と同じコードなら重ねない)。"""
    return ["00000", region.city_code, *[c for c in region.wards if c != region.city_code]]


def _call(endpoint: str, params: dict) -> dict:
    app_id = load_env().get("ESTAT_APP_ID")
    if not app_id:
        raise RuntimeError("ESTAT_APP_ID が .env に無い")
    r = requests.get(BASE + endpoint, params={"appId": app_id, **params}, headers={"User-Agent": USER_AGENT}, timeout=120)
    r.raise_for_status()
    time.sleep(1)
    return r.json()


def stats_data(stats_id: str, areas: list[str], force: bool = False) -> pd.DataFrame:
    """統計表を取得して、分類の名称を付けた DataFrame にする。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    f = CACHE / f"{stats_id}_{'-'.join(areas)[:60]}.json"
    if f.exists() and not force:
        j = json.loads(f.read_text(encoding="utf-8"))
    else:
        j = _call("getStatsData", {"statsDataId": stats_id, "cdArea": ",".join(areas), "metaGetFlg": "Y", "cntGetFlg": "N", "limit": 100000})
        res = j["GET_STATS_DATA"]["RESULT"]
        if res["STATUS"] != 0:
            raise RuntimeError(f"e-Stat {stats_id}: {res['ERROR_MSG']}")
        f.write_text(json.dumps(j, ensure_ascii=False), encoding="utf-8")
    sd = j["GET_STATS_DATA"]["STATISTICAL_DATA"]
    names: dict[str, dict[str, str]] = {}
    for c in sd["CLASS_INF"]["CLASS_OBJ"]:
        cl = c["CLASS"] if isinstance(c["CLASS"], list) else [c["CLASS"]]
        names[c["@id"]] = {x["@code"]: x["@name"] for x in cl}
    values = sd["DATA_INF"]["VALUE"]
    values = values if isinstance(values, list) else [values]
    rows = []
    for v in values:
        raw = v.get("$", "")
        try:
            num = float(raw)
        except ValueError:
            num = None  # 秘匿(X)や該当なし(-)
        rows.append({"cat01": v["@cat01"], "industry": names["cat01"].get(v["@cat01"], ""), "area": v["@area"],
                     "area_name": names["area"].get(v["@area"], ""), "value": num, "raw": raw})
    df = pd.DataFrame(rows)
    df.attrs["title"] = sd["TABLE_INF"]["TITLE"]["$"] if isinstance(sd["TABLE_INF"]["TITLE"], dict) else sd["TABLE_INF"]["TITLE"]
    df.attrs["survey_date"] = sd["TABLE_INF"].get("SURVEY_DATE")
    return df


if __name__ == "__main__":
    from pipeline.common import load_regions
    for reg in load_regions():
        for sid in (TABLE_ESTABLISHMENTS, TABLE_EMPLOYEES):
            d = stats_data(sid, areas_of(reg))
            print(reg.name, sid, d.attrs["title"], len(d), "行")
            print(d[(d.cat01.isin(["E", "244", "246"])) & (d.area.isin(["00000", reg.city_code]))].to_string(index=False))
