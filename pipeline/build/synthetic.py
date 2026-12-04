"""合成データ(供給側)を生成して data/synthetic/ に書く。

すべてのレコードに is_synthetic = true、confidence = sample を付ける。
乱数の種を固定しているので、何度実行しても同じ結果になる。
町丁の境界だけは実データ(e-Stat)を使い、その内側に架空の事業所を置く。
"""
from __future__ import annotations

import random

import yaml
from shapely.geometry import Point

from pipeline.common import CONFIG, SYNTHETIC, Region, load_regions, write_json
from pipeline.transform.towns import load_towns

SEED = 20261204
N_ESTABLISHMENTS = 500
RETRIEVED = "2026-12-04"
PROV = {"source_id": "synthetic_supply", "retrieved_at": RETRIEVED, "is_synthetic": True, "confidence": "sample"}

# 地域ごとの架空の設定。区の重み、区別の製造業従業者数(架空)、id の接頭辞。載っていない地域は均等に割る
PROFILE = {
    "kawasaki": {"weight": {"川崎区": 0.34, "幸区": 0.12, "中原区": 0.17, "高津区": 0.20, "宮前区": 0.05, "多摩区": 0.08, "麻生区": 0.04},
                 "ward_emp": {"川崎区": 21000, "幸区": 9000, "中原区": 12000, "高津区": 9500, "宮前区": 1800, "多摩区": 3200, "麻生区": 1500},
                 "prefix": "", "zone_main": "川崎区", "zone_sub": ["幸区", "中原区", "高津区"]},
    "ota": {"weight": {"大田区": 1.0}, "ward_emp": {"大田区": 23000}, "prefix": "ota-", "zone_main": "大田区", "zone_sub": ["大田区"]},
}
BANDS = ["1-4", "5-9", "10-29", "30-99", "100-299", "300+"]
BAND_W = [0.45, 0.25, 0.20, 0.08, 0.015, 0.005]
BAND_RANGE = {"1-4": (1, 4), "5-9": (5, 9), "10-29": (10, 29), "30-99": (30, 99), "100-299": (100, 299), "300+": (300, 600)}
CAP_WEIGHT = {
    "machining": 18, "sheet_metal": 10, "press": 6, "casting_forging": 3, "welding": 7, "surface_treatment": 7,
    "plastic_molding": 6, "pcb_assembly": 7, "mold": 4, "assembly": 12, "prototyping": 4, "inspection": 5,
    "chemical_materials": 6, "software_embedded": 5,
}
EQUIPMENT = {
    "machining": ["マシニングセンタ 3台", "NC旋盤 5台", "5軸加工機 1台"], "sheet_metal": ["レーザー加工機 1台", "ベンダー 3台"],
    "press": ["サーボプレス 80t"], "welding": ["TIG溶接機 4台"], "surface_treatment": ["無電解ニッケルめっき槽", "粉体塗装ライン"],
    "plastic_molding": ["射出成形機 100t 4台"], "pcb_assembly": ["マウンター 2ライン"], "mold": ["ワイヤ放電加工機 2台"],
    "inspection": ["三次元測定機 1台"], "assembly": ["天井クレーン 5t"],
}
EVIDENCE = ["産業分類からの推定", "名簿", "自社Web", "調査"]
EVIDENCE_W = [0.70, 0.18, 0.07, 0.05]


def _point_in(poly, rng: random.Random) -> Point:
    minx, miny, maxx, maxy = poly.bounds
    for _ in range(200):
        p = Point(rng.uniform(minx, maxx), rng.uniform(miny, maxy))
        if poly.contains(p):
            return p
    return poly.representative_point()


def generate(region: Region) -> dict:
    rng = random.Random(SEED)
    prof = PROFILE.get(region.id) or {"weight": {w: 1.0 for w in region.ward_names}, "ward_emp": {w: 5000 for w in region.ward_names},
                                      "prefix": region.id + "-", "zone_main": region.ward_names[0], "zone_sub": region.ward_names}
    WARD_WEIGHT = prof["weight"]
    seq = load_regions().index(region)  # 合成の法人番号が地域間で重ならないようにする
    caps = yaml.safe_load((CONFIG / "capabilities.yaml").read_text(encoding="utf-8"))["capabilities"]
    cap_by_id = {c["id"]: c for c in caps}
    towns = load_towns(region)
    by_ward = {w: towns[towns["ward"] == w].reset_index(drop=True) for w in WARD_WEIGHT}

    est, est_caps, certs, acts = [], [], [], []
    for i in range(1, N_ESTABLISHMENTS + 1):
        ward = rng.choices(list(WARD_WEIGHT), weights=list(WARD_WEIGHT.values()))[0]
        town = by_ward[ward].iloc[rng.randrange(len(by_ward[ward]))]
        pt = _point_in(town.geometry, rng)
        band = rng.choices(BANDS, weights=BAND_W)[0]
        n_caps = rng.choices([1, 2, 3], weights=[0.55, 0.32, 0.13])[0]
        cap_ids: list[str] = []
        while len(cap_ids) < n_caps:
            c = rng.choices(list(CAP_WEIGHT), weights=list(CAP_WEIGHT.values()))[0]
            if c not in cap_ids:
                cap_ids.append(c)
        codes = cap_by_id[cap_ids[0]]["jsic_codes"]
        eid = f"syn-{prof['prefix']}{i:04d}"
        corp = f"0{seq}{i:011d}"  # 先頭0は実在の法人番号では使われない(検査用数字は1〜9)
        est.append({
            **PROV, "id": eid, "corporate_number": corp, "name": f"サンプル製作所 {i:04d}",
            "address": f"{region.address_city}{ward}{town['name']}(架空)", "ward": ward,
            "lat": round(pt.y, 6), "lon": round(pt.x, 6), "geocode_level": "町丁",
            "jsic_code": rng.choice(codes) if codes else None, "employee_band": band,
            "employees": rng.randint(*BAND_RANGE[band]) if rng.random() < 0.3 else None,
            "is_hq": rng.random() < 0.8,
        })
        for c in cap_ids:
            ev = rng.choices(EVIDENCE, weights=EVIDENCE_W)[0]
            if not cap_by_id[c]["jsic_codes"] and ev == "産業分類からの推定":
                ev = "名簿"
            est_caps.append({
                **PROV, "establishment_id": eid, "capability_id": c, "evidence": ev,
                "equipment": rng.choice(EQUIPMENT[c]) if c in EQUIPMENT and ev != "産業分類からの推定" else None,
                "capacity_hours_per_year": None,
            })
        if rng.random() < 0.18:
            certs.append({**PROV, "establishment_id": eid, "standard": "ISO 9001", "scope": "金属部品の製造(架空)"})
        if rng.random() < 0.03:
            certs.append({**PROV, "establishment_id": eid, "standard": "JIS Q 9100", "scope": "航空宇宙部品の製造(架空)"})
        if rng.random() < 0.08:
            certs.append({**PROV, "establishment_id": eid, "standard": "ISO 14001", "scope": "事業所全体(架空)"})
        for _ in range(rng.choices([0, 1, 2], weights=[0.75, 0.2, 0.05])[0]):
            acts.append({**PROV, "corporate_number": corp, "type": "補助金", "title": "ものづくり補助金(架空の採択)",
                         "date": f"{rng.randint(2019, 2025)}-0{rng.randint(1, 9)}-01", "amount": rng.choice([5, 7.5, 10, 12.5]) * 1_000_000})
        for _ in range(rng.choices([0, 1, 3, 8], weights=[0.8, 0.1, 0.07, 0.03])[0]):
            acts.append({**PROV, "corporate_number": corp, "type": "特許", "title": "架空の特許", "date": f"{rng.randint(2015, 2025)}-06-01", "amount": None})

    # 地域統計(架空)。町丁別の製造業、区・市・全国の産業小分類別
    stats = []
    per_town: dict[str, list] = {}
    for e in est:
        pass
    town_of = {}
    for _, t in towns.iterrows():
        town_of[t["area_code"]] = t
    # 事業所を町丁に割り当て直して数える
    counts: dict[str, list[int]] = {}
    for e in est:
        p = Point(e["lon"], e["lat"])
        w = by_ward[e["ward"]]
        hit = w[w.contains(p)]
        if len(hit):
            code = hit.iloc[0]["area_code"]
            c = counts.setdefault(code, [0, 0])
            c[0] += 1
            c[1] += rng.randint(*BAND_RANGE[e["employee_band"]])
    for _, t in towns.iterrows():
        n, emp = counts.get(t["area_code"], [0, 0])
        # 実際の事業所は合成の500件より多い想定で、架空の倍率を掛ける
        k = rng.uniform(4, 9) if n else rng.choice([0, 0, 1, 2])
        stats.append({**PROV, "area_code": t["area_code"], "area_name": t["name"], "area_level": "町丁", "year": 2021, "jsic_code": "E",
                      "establishments": int(n * k) if n else int(k), "employees": int(emp * k) if n else int(k * rng.randint(2, 12)),
                      "shipments_jpy": None, "value_added_jpy": None})
    all_codes = sorted({c for cap in caps for c in cap["jsic_codes"]})
    city_total_emp = 0
    nat_total_emp = 7_500_000  # 架空
    for code in all_codes:
        city_emp = rng.randint(150, 3500)
        nat_emp = rng.randint(20_000, 250_000)
        city_total_emp += city_emp
        stats.append({**PROV, "area_code": region.city_code, "area_name": region.name, "area_level": "市", "year": 2021, "jsic_code": code,
                      "establishments": max(1, city_emp // rng.randint(8, 40)), "employees": city_emp,
                      "shipments_jpy": city_emp * rng.randint(20, 80) * 1_000_000, "value_added_jpy": None})
        stats.append({**PROV, "area_code": "00000", "area_name": "全国", "area_level": "全国", "year": 2021, "jsic_code": code,
                      "establishments": nat_emp // 20, "employees": nat_emp, "shipments_jpy": None, "value_added_jpy": None})
    stats.append({**PROV, "area_code": region.city_code, "area_name": region.name, "area_level": "市", "year": 2021, "jsic_code": "E",
                  "establishments": 2900, "employees": int(city_total_emp * 1.6), "shipments_jpy": None, "value_added_jpy": None})
    stats.append({**PROV, "area_code": "00000", "area_name": "全国", "area_level": "全国", "year": 2021, "jsic_code": "E",
                  "establishments": 410_000, "employees": nat_total_emp, "shipments_jpy": None, "value_added_jpy": None})
    ward_emp = prof["ward_emp"]
    code_of = {v: k for k, v in region.wards.items()}
    for name in ward_emp:
        code = code_of[name]
        stats.append({**PROV, "area_code": code, "area_name": name, "area_level": "区", "year": 2020, "jsic_code": "E",
                      "establishments": None, "employees": ward_emp[name], "shipments_jpy": None, "value_added_jpy": None})

    # ゾーン(架空)。実在の町丁の形を借り、用途・名称は架空
    zones = []
    kw = by_ward[prof["zone_main"]]
    picks = [("用途地域", "工業専用地域(サンプル)", 6), ("用途地域", "準工業地域(サンプル)", 5), ("工業用地", "工業団地(サンプル)", 3), ("土地利用転換", "土地利用転換エリア(サンプル)", 2)]
    zi = 0
    for cat, label, n in picks:
        pool = kw if cat != "用途地域" or "専用" in label else by_ward[rng.choice(prof["zone_sub"])]
        for _ in range(n):
            t = pool.iloc[rng.randrange(len(pool))]
            zi += 1
            zones.append({"type": "Feature", "geometry": t.geometry.__geo_interface__,
                          "properties": {**PROV, "id": f"zone-{zi:03d}", "category": cat, "name": f"{label} {zi}", "attributes": {"備考": "範囲は架空"}}})

    return {
        "supply": {"establishments": est, "establishment_capabilities": est_caps, "certifications": certs,
                   "corporate_activities": acts, "area_stats": stats},
        "zones": {"type": "FeatureCollection", "features": zones},
    }


def main() -> None:
    for region in load_regions():
        d = generate(region)
        write_json(SYNTHETIC / region.id / "supply.json", d["supply"])
        write_json(SYNTHETIC / region.id / "zones.geojson", d["zones"])
        s = d["supply"]
        print(f"合成データ({region.name}): 事業所 {len(s['establishments'])} / 能力 {len(s['establishment_capabilities'])} / 認証 {len(s['certifications'])} / "
              f"活動 {len(s['corporate_activities'])} / 地域統計 {len(s['area_stats'])} / ゾーン {len(d['zones']['features'])}")


if __name__ == "__main__":
    main()
