"""静的ファイルを apps/web/public/data に出力する。

  python -m pipeline.build.build --supply synthetic   # 合成データ(フェーズ1〜3)
  python -m pipeline.build.build --supply real        # 実データ(フェーズ4。data/raw の整形結果を使う)

対象地域(config/regions.yaml)ごとに data/{地域id}/ へ供給側のファイルを出す。テーマと実証は地域共通。
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json

import yaml

from pipeline.build.theme import expand_theme
from pipeline.common import CONFIG, MANUAL, OUT, SYNTHETIC, Region, load_regions, read_json, write_json
from pipeline.transform.towns import load_towns


MFG_SOURCE = "estat_kkj_2025_mfg"  # 出荷額・付加価値額の行のソースID(pipeline.transform.supply_real.MFG_SOURCE と同じ)

def _bool(s: str) -> bool:
    return str(s).strip().lower() in ("true", "1", "yes")


def _num(s: str):
    s = (s or "").strip()
    return float(s) if s else None


def read_csv(name: str) -> list[dict]:
    path = MANUAL / name
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return [dict(r) for r in csv.DictReader(f)]


def _prov(r: dict) -> dict:
    return {"source_id": r["source_id"], "retrieved_at": r["retrieved_at"], "is_synthetic": _bool(r["is_synthetic"]), "confidence": r["confidence"]}


def facilities(region: Region) -> list[dict]:
    """region 列がその地域のid、または * (全地域共通)の行。"""
    return [{**_prov(r), "id": r["id"], "name": r["name"], "category": r["category"], "lat": float(r["lat"]), "lon": float(r["lon"]),
             "description": r["description"]} for r in read_csv("facilities.csv") if r.get("region", "*").strip() in ("*", "", region.id)]


def pilots() -> dict:
    ps = [{**_prov(r), "id": r["id"], "theme_id": r["theme_id"], "actor_id": r["actor_id"] or None, "actor_name": r["actor_name"],
           "title": r["title"], "company": r["company"], "site": r["site"], "lat": _num(r["lat"]), "lon": _num(r["lon"]),
           "tech_area": r["tech_area"], "start": r["start"] or None, "end": r["end"] or None, "status": r["status"]} for r in read_csv("pilots.csv")]
    cs = [{**_prov(r), "id": r["id"], "theme_id": r["theme_id"], "actor_name": r["actor_name"], "site": r["site"], "challenge": r["challenge"],
           "wanted_tech": r["wanted_tech"], "recruiting": r["recruiting"]} for r in read_csv("challenges.csv")]
    return {"pilots": ps, "challenges": cs}


def reference(region: Region, supply_mode: str, supply: dict, zones: dict | None = None, zones_withheld: bool = False) -> dict:
    loc = region.local_label
    cap_y = yaml.safe_load((CONFIG / "capabilities.yaml").read_text(encoding="utf-8"))
    g = cap_y["defaults"]["hours_per_employee_year"]
    caps = [{"id": c["id"], "name": c["name"], "jsic_codes": [str(x) for x in c["jsic_codes"]],
             "hours_per_employee_year": c.get("hours_per_employee_year", g), "note": c.get("note", "")} for c in cap_y["capabilities"]]
    src_y = yaml.safe_load((CONFIG / "sources.yaml").read_text(encoding="utf-8"))["sources"]
    sources = [{**s, "retrieved_at": str(s["retrieved_at"]) if s.get("retrieved_at") else None} for s in src_y]
    used = {r["source_id"]: r["retrieved_at"] for table in supply.values() if isinstance(table, list) for r in table}
    used.update({f["properties"]["source_id"]: f["properties"]["retrieved_at"] for f in (zones or {}).get("features", [])})
    if supply_mode == "real" and supply["establishments"]:
        today = supply["establishments"][0]["retrieved_at"]
        used.setdefault("isj", today)        # ジオコーディングに使用
        used.setdefault("houjin_bangou", today)  # 法人の母集団に使用
    for s in sources:
        s.setdefault("retrieved_at", None)
        if s["id"] in used:
            s["retrieved_at"] = used[s["id"]]
    for s in sources:
        if s["id"] in used and s.get("status") == "データ未取得":
            s["status"] = "取得済"
    for s in sources:
        if s["id"] in ("estat_boundary_2020", "gsi_pale", "synthetic_demand", "synthetic_pilots", "manual_facilities") and not s["retrieved_at"]:
            s["retrieved_at"] = "2026-12-04"
    scoring = yaml.safe_load((CONFIG / "scoring.yaml").read_text(encoding="utf-8"))
    total = sum(scoring["weights"].values())
    if abs(total - 1) > 1e-9:
        raise ValueError(f"scoring.yaml の重みの合計が 1 でない: {total}")
    syn = supply_mode == "synthetic"
    if syn:
        lay = lambda sid: {"status": "サンプル", "source_id": sid}  # noqa: E731
        layers = {k: lay("synthetic_supply") for k in ("establishments", "town_stats", "zones", "specialization", "workforce")}
    else:
        st = [r for r in supply["area_stats"] if r["source_id"] != MFG_SOURCE]  # 出荷額・付加価値額の行(別の調査・別の年)は判定に使わない
        has = lambda level, small=False: any(r["area_level"] == level and (len(r["jsic_code"]) == 3 or not small) for r in st)  # noqa: E731
        cats = {f["properties"]["category"] for f in (zones or {}).get("features", [])}
        real = lambda ok, sid, note=None: {"status": "実データ" if ok else "データ未取得", "source_id": sid, **({"note": note} if note else {})}  # noqa: E731
        layers = {
            "establishments": real(bool(supply["establishments"]), "gbizinfo", "gBizINFOで業種が製造業の法人と、PRTR届出の製造事業所。業種不明の法人は載せていない"),
            "town_stats": real(has("町丁"), "estat_census_2021_town"),
            "zones": real(bool(cats), "ksj", (f"用途地域は国土数値情報に収録があるが、{region.zones_note}。" if zones_withheld else f"用途地域(工業系3種)のみ。{region.zones_note}。")
                          + "工業用地は国土数値情報の使用許諾(非商用・再配布不可)のため公開版に載せていない。土地利用転換エリアはデータ未取得(公表資料の図面からの手入力が必要)"),
            "specialization": real(has("市", True) and has("全国", True), "estat_census_2021_city"),
            "workforce": real(has("区"), "estat_census_2021_city", "令和3年経済センサスの区別・製造業従業者数(従業地ベース)"),
        }
    layers.update({
        "towns": {"status": "実データ", "source_id": "estat_boundary_2020"},
        "facilities": {"status": "サンプル", "source_id": "manual_facilities", "note": "位置は概略"},
        "transactions": {"status": "データ未取得", "source_id": None, "note": "企業間の取引関係は有料データのため未取得。距離と所要時間の概算で代用"},
    })
    n = len(supply["establishments"])
    census = next((r["establishments"] for r in supply["area_stats"] if r["area_level"] == "市" and r["jsic_code"] == "E" and r["source_id"] != MFG_SOURCE), None)
    coverage = {
        "census_manufacturing_establishments": census, "listed_establishments": n,
        "rate": (n / census) if census else None,
        "note": "合成データのため参考値(経済センサスの値も架空)" if syn else
        f"令和3年経済センサス‐活動調査の{loc}製造業事業所数に対する割合。公開データで業種が分かる事業所だけを載せているため低い。能力カテゴリまで付いているのはその一部",
    }
    return {"capabilities": caps, "sources": sources, "scoring": scoring, "defaults": cap_y["defaults"], "layers": layers,
            "coverage": coverage, "built_at": dt.datetime.now().isoformat(timespec="seconds")}


def build_region(region: Region, supply_mode: str, report: list) -> tuple[int, int]:
    out = OUT / region.id
    withheld = False
    if supply_mode == "synthetic":
        supply = read_json(SYNTHETIC / region.id / "supply.json")
        zones = read_json(SYNTHETIC / region.id / "zones.geojson")
    else:
        from pipeline.transform import supply_real

        stats: dict = {}
        supply = supply_real.build_establishments(region, stats)
        supply["area_stats"] = supply_real.build_area_stats(region, load_towns(region), stats)
        zones = supply_real.build_zones(region, stats)
        withheld = stats["zones_withheld"]
        report.append((region, stats))
    supply["facilities"] = facilities(region)

    write_json(out / "supply.json", supply)
    write_json(out / "zones.geojson", zones)

    towns = load_towns(region)
    towns["source_id"] = "estat_boundary_2020"
    gj = json.loads(towns.to_json())
    for f in gj["features"]:
        f.pop("id", None)
        f["geometry"] = _round(f["geometry"])
    write_json(out / "towns.geojson", gj)
    write_json(out / "reference.json", reference(region, supply_mode, supply, zones, withheld))
    return len(supply["establishments"]), len(gj["features"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--supply", choices=["synthetic", "real"], default="synthetic")
    args = ap.parse_args()

    regions = load_regions()
    report: list = []
    counts = {r.name: build_region(r, args.supply, report) for r in regions}
    write_json(OUT / "regions.json", [r.public() for r in regions])
    if report:
        from pipeline.build.quality import write_report
        write_report(report)

    index, expanded = [], []
    # hydrogen(最初のテーマ)を先頭に、残りはファイル名順
    paths = sorted((CONFIG / "themes").glob("*.yaml"), key=lambda p: (p.stem != "hydrogen", p.stem))
    for path in paths:
        t = expand_theme(path)
        expanded.append(t)
        tid = t["theme"]["id"]
        write_json(OUT / "themes" / f"{tid}.json", t)
        index.append({"id": tid, "name": t["theme"]["name"], "unit_label": t["theme"]["unit_label"], "file": f"themes/{tid}.json"})
    write_json(OUT / "themes" / "index.json", index)
    from pipeline.build.assumptions import write_assumptions
    write_assumptions(expanded)

    write_json(OUT / "pilots.json", pilots())
    print(f"出力先: {OUT}  テーマ {len(index)} / " + " / ".join(f"{k}: 事業所 {n}・町丁 {t}" for k, (n, t) in counts.items()))


def _round(geom: dict, nd: int = 5) -> dict:
    def r(x):
        return [r(i) for i in x] if isinstance(x[0], (list, tuple)) else [round(x[0], nd), round(x[1], nd)]
    return {"type": geom["type"], "coordinates": r(geom["coordinates"])}


if __name__ == "__main__":
    main()
