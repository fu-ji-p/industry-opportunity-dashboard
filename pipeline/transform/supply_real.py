"""実データから供給側のテーブルを組み立てる(9章 手順1〜9)。

取得できない項目は推測で埋めない。業種が分からない法人は対象から外し、
能力は根拠がはっきりしているものだけに付ける。処理の件数は stats に集めて品質レポートに出す。
"""
from __future__ import annotations

import csv
import hashlib
import os
import json
import re
import unicodedata
from collections import Counter, defaultdict

import geopandas as gpd
import yaml

from pipeline.common import CONFIG, MANUAL, RAW, ROOT, TODAY, Region
from pipeline.fetch import houjin as houjin_fetch
from pipeline.transform import infer_manufacturing
from pipeline.transform.geocode import Geocoder, kanji_num, split_ward

csv.field_size_limit(1 << 30)
DL = RAW / "gbizinfo_dl"
PROCESSED = ROOT / "data" / "processed"
INFERRED = "公開データからの推定"  # 判断49。業種不明の法人を認定・特許から製造業と推定した場合の根拠

# PRTR の業種(届出様式の区分) → 日本標準産業分類(第13回改定)の中分類。1対1に対応するものだけ
PRTR_TO_JSIC = {
    "1200": "09", "1300": "10", "1400": "11", "1500": "11", "1600": "12", "1700": "13", "1800": "14", "1900": "15",
    "2000": "16", "2060": "16", "2100": "17", "2200": "18", "2300": "19", "2400": "20", "2500": "21", "2600": "22",
    "2700": "23", "2800": "24", "3100": "31",
    # 一般機械(2900)・電気機械(3000)・精密機械(3200)は、第13回改定で複数の中分類に分かれたため対応なし
}

# 事業概要の記載から能力を読み取る語。加工方法を直接示す語だけにしている
KEYWORDS = {
    "machining": r"切削|旋盤|マシニング|機械加工|研削|部品加工",
    "sheet_metal": r"板金|製缶",
    "press": r"プレス加工|金属プレス",
    "casting_forging": r"鋳造|鍛造|鋳物|ダイカスト",
    "welding": r"溶接",
    "surface_treatment": r"めっき|メッキ|鍍金|塗装|表面処理|熱処理|アルマイト",
    "plastic_molding": r"射出成形|プラスチック成形|樹脂成形|プラスチック製品|プラスチック容器",
    "pcb_assembly": r"プリント基板|基板実装|プリント配線",
    "mold": r"金型",
    "assembly": r"組立|組み立て|制御盤|配電盤|ワイヤーハーネス",
    "prototyping": r"試作",
    "inspection": r"非破壊検査|受託検査|校正",
    "chemical_materials": r"化学工業|化学薬品|化学製品|石油精製",
    "software_embedded": r"ソフトウ[ェエ]ア|組込|組み込み",
}


def _nfkc(s: str) -> str:
    return unicodedata.normalize("NFKC", s or "").strip()


def _norm_name(s: str) -> str:
    s = re.sub(r"\s+", "", _nfkc(s))
    return re.sub(r"株式会社|有限会社|合同会社|\(株\)|\(有\)", "", s)


def _band(n: float | None) -> str:
    if n is None:
        return "不明"
    for hi, label in ((4, "1-4"), (9, "5-9"), (29, "10-29"), (99, "30-99"), (299, "100-299")):
        if n <= hi:
            return label
    return "300+"


def _int(s: str) -> int | None:
    s = _nfkc(s).replace(",", "")
    return int(s) if s.isdigit() else None


def _read(path) -> list[dict]:
    if not path or not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def _date(s: str) -> str | None:
    s = _nfkc(s)[:10]
    return s if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s) else None


def clean_capability_by_major() -> dict[str, str]:
    """中分類 → 能力。その中分類に属する小分類(capabilities.yaml に載っているもの)がすべて同じ1つの能力に対応するときだけ返す。"""
    caps = yaml.safe_load((CONFIG / "capabilities.yaml").read_text(encoding="utf-8"))["capabilities"]
    by_major: dict[str, set[str]] = defaultdict(set)
    for c in caps:
        for code in c["jsic_codes"]:
            by_major[str(code)[:2]].add(c["id"])
    return {m: next(iter(s)) for m, s in by_major.items() if len(s) == 1}


def build_establishments(region: Region, stats: dict) -> dict:
    geo = Geocoder(region)
    rid = region.id
    sw = lambda a: split_ward(a, region)  # noqa: E731
    log: list[dict] = []

    # 手順1 法人の取得
    houjin: dict[str, dict] = {}
    for hp in houjin_fetch.files(region.pref_code):
        with hp.open(encoding="utf-8", newline="") as f:
            for r in csv.reader(f):
                if region.ward_of_city(r[10]) and not r[18]:
                    houjin[r[1]] = {"name": r[6], "address": r[9] + r[10] + r[11]}
    stats["houjin_active"] = len(houjin)

    # 手順2 属性の付与(gBizINFO)
    basic = {r["法人番号"]: r for r in _read(DL / f"{rid}_Kihonjoho.csv") + _read(DL / f"{rid}_external_Kihonjoho.csv")
             if not r["登記記録の閉鎖等年月日"]}
    stats["gbiz_matched"] = sum(1 for n in houjin if n in basic)
    stats["gbiz_industry_filled"] = sum(1 for n in houjin if basic.get(n, {}).get("事業種目"))
    stats["gbiz_employees_filled"] = sum(1 for n in houjin if basic.get(n, {}).get("従業員数"))
    mfg = {n for n, r in basic.items() if r["事業種目"].startswith("E")}
    stats["gbiz_manufacturing_local"] = len(mfg & houjin.keys())
    stats["gbiz_manufacturing_external"] = len(mfg - houjin.keys())
    sites: dict[str, list[dict]] = defaultdict(list)
    for r in _read(DL / f"{rid}_sites_Jigyousyojoho.csv"):
        if not r["全喪年月日"]:
            sites[r["法人番号"]].append(r)

    cands: list[dict] = []
    for n in sorted(mfg):
        b = basic[n]
        rows = [r for r in sites.get(n, []) if sw(r["事業所住所"])[0]]
        if rows:
            for r in rows:
                addr = re.sub(r"[\s　]+", "", r["事業所住所"])
                cands.append({"src": "gbizinfo", "corp": n, "name": b["商号または名称"], "site": _nfkc(r["名称"]), "address": addr,
                              "employees": (_int(r["被保険者数"]) or None), "emp_basis": "厚生年金の被保険者数", "jsic": "E",
                              "is_hq": sw(addr) == sw(b["登記住所"])})
        elif n in houjin:
            single = _int(b["従業員数"])
            cands.append({"src": "gbizinfo", "corp": n, "name": b["商号または名称"], "site": "", "address": houjin[n]["address"],
                          "employees": single, "emp_basis": "法人全体の従業員数(gBizINFO)" if single else None, "jsic": "E", "is_hq": True})

    # 手順3 製造拠点の補完(PRTR)
    prtr_rows = 0
    pp = RAW / "prtr" / "R06" / "本紙.txt"
    if pp.exists():
        with pp.open(encoding="cp932", newline="") as f:
            for r in csv.reader(f):
                if len(r) > 21 and r[16] == region.pref_name and region.ward_of_city(r[17]) and "1200" <= r[21] < "3500":
                    prtr_rows += 1
                    corp = r[11] if re.fullmatch(r"\d{13}", r[11]) else None
                    cands.append({"src": "prtr", "corp": corp, "name": _nfkc(r[10]).replace(" ", ""), "site": _nfkc(r[13]),
                                  "address": r[16] + r[17] + r[18], "employees": _int(r[19]), "emp_basis": "PRTR届出の事業所従業員数",
                                  "jsic": PRTR_TO_JSIC.get(r[21]), "prtr_industry": r[20], "is_hq": "本社" in r[13]})
    stats["prtr_manufacturing_sites"] = prtr_rows

    # 手順3 製造拠点の補完(data/manual/establishments.csv の名簿・調査)
    manual_rows = 0
    mp = MANUAL / "establishments.csv"
    if mp.exists():
        with mp.open(encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                if not (r.get("name") or "").strip() or not sw(r["address"])[0]:
                    continue  # 空行と、この地域の外の行(他の地域のビルドで取り込む)
                manual_rows += 1
                syn = str(r["is_synthetic"]).strip().lower() in ("true", "1", "yes")
                corp = r["corporate_number"].strip()
                cands.append({"src": r["source_id"].strip(), "corp": corp if re.fullmatch(r"\d{13}", corp) else None, "name": _nfkc(r["name"]),
                              "site": _nfkc(r.get("site_name", "")), "address": r["address"].strip(), "employees": _int(r.get("employees", "")),
                              "emp_basis": "名簿・調査の記載", "jsic": (r.get("jsic_code") or "").strip() or None, "is_hq": False, "manual": True,
                              "prov": {"source_id": r["source_id"].strip(), "retrieved_at": r["retrieved_at"].strip(), "is_synthetic": syn, "confidence": r["confidence"].strip()},
                              "caps": [c.strip() for c in (r.get("capabilities") or "").split(";") if c.strip()],
                              "evidence": (r.get("evidence") or "名簿").strip(), "equipment": (r.get("equipment") or "").strip() or None,
                              "certs": [c.strip() for c in (r.get("certifications") or "").split(";") if c.strip()]})
    stats["manual_list_rows"] = manual_rows

    # 手順5 製造業の絞り込み:業種不明の法人は除外。ただし認定・特許から製造業と推定できる法人は、推定と明示して載せる(判断49)
    known = set(mfg) | {c["corp"] for c in cands if c["corp"]}
    inferred = [x for x in infer_manufacturing.infer(region, known) if set(x["rules"]) & set(infer_manufacturing.ADOPTED) and x["corp"] in houjin]
    iprov = {"source_id": "gbizinfo_inferred", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "estimated"}
    for x in inferred:
        n, b = x["corp"], basic[x["corp"]]
        rules = [k for k in x["rules"] if k in infer_manufacturing.ADOPTED]
        extra = {"jsic": "E", "prov": iprov, "caps": x["caps"] if "B" in rules else [], "evidence": INFERRED, "inferred": True,
                 "note": "/".join(x["detail_by_rule"][k] for k in rules)}
        rows = [r for r in sites.get(n, []) if sw(r["事業所住所"])[0]]
        if rows:
            for r in rows:
                addr = re.sub(r"[\s　]+", "", r["事業所住所"])
                cands.append({"src": "gbizinfo_inferred", "corp": n, "name": b["商号または名称"], "site": _nfkc(r["名称"]), "address": addr,
                              "employees": (_int(r["被保険者数"]) or None), "emp_basis": "厚生年金の被保険者数",
                              "is_hq": sw(addr) == sw(b["登記住所"]), **extra})
        else:
            single = _int(b["従業員数"])
            cands.append({"src": "gbizinfo_inferred", "corp": n, "name": b["商号または名称"], "site": "", "address": houjin[n]["address"],
                          "employees": single, "emp_basis": "法人全体の従業員数(gBizINFO)" if single else None, "is_hq": True, **extra})
    stats["inferred_corps"] = len(inferred)
    stats["inferred_by_rule"] = {k: sum(1 for x in inferred if k in x["rules"]) for k in infer_manufacturing.ADOPTED}
    known |= {x["corp"] for x in inferred}
    stats["excluded_unknown_industry"] = sum(1 for n in houjin if n not in known and not basic.get(n, {}).get("事業種目"))
    stats["excluded_non_manufacturing"] = sum(1 for n in houjin if n not in known and basic.get(n, {}).get("事業種目"))

    # 手順6 ジオコーディング
    for c in cands:
        ward, rest = sw(c["address"])
        c["ward"] = ward
        if ward:
            h = geo.geocode(ward, rest)
            c.update(lat=h.lat, lon=h.lon, level=h.level, town=h.town)
    outside = [c for c in cands if not c["ward"]]
    cands = [c for c in cands if c["ward"]]
    stats["outside_city_dropped"] = len(outside)

    # 手順4 名寄せ:法人番号+町丁が同じものは同じ事業所。法人番号が無いものは名称+住所
    merged: dict[tuple, dict] = {}
    for c in sorted(cands, key=lambda c: (not c.get("manual"), c["src"] != "prtr", c["corp"] or "", c["address"])):
        key = (c["corp"], c["ward"], c["town"]) if c["corp"] else None
        if key is None:
            hit = next((k for k, m in merged.items() if _norm_name(m["name"]) == _norm_name(c["name"]) and (m["ward"], m["town"]) == (c["ward"], c["town"])), None)
            key = hit or ("name:" + _norm_name(c["name"]), c["ward"], c["town"])
            log.append({"判断": "名称と住所で統合" if hit else "法人番号なし・単独で登録", "法人番号": "", "名称": c["name"], "住所": c["address"], "ソース": c["src"]})
        if key in merged:
            m = merged[key]
            m["srcs"].add(c["src"])
            if m["employees"] is None and c["employees"] is not None:
                m["employees"], m["emp_basis"] = c["employees"], c["emp_basis"]
            m["is_hq"] = m["is_hq"] or c["is_hq"]
            log.append({"判断": "法人番号と町丁が一致・統合", "法人番号": c["corp"] or "", "名称": c["name"], "住所": c["address"], "ソース": f"{c['src']} → {m['src']}"})
        else:
            merged[key] = {**c, "srcs": {c["src"]}}
    (PROCESSED / rid).mkdir(parents=True, exist_ok=True)
    with (PROCESSED / rid / "dedupe_log.csv").open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["判断", "法人番号", "名称", "住所", "ソース"])
        w.writeheader()
        w.writerows(log)
    stats["dedupe_merged"] = sum(1 for x in log if "統合" in x["判断"])
    stats["dedupe_no_number"] = sum(1 for x in log if not x["法人番号"])

    # 手順7 能力の付与
    clean = clean_capability_by_major()
    est, caps, certs = [], [], []
    seq: Counter = Counter()
    for m in merged.values():
        base = m["corp"] or "x" + hashlib.sha1(_norm_name(m["name"]).encode()).hexdigest()[:8]
        seq[base] += 1
        eid = f"est-{rid}-{base}-{seq[base]}"  # 同じ法人が複数の対象地域に事業所を持つので、地域idを含める
        conf = "official" if m["src"] == "prtr" else "reported"
        prov = m.get("prov") or {"source_id": m["src"], "retrieved_at": TODAY, "is_synthetic": False, "confidence": conf}
        name = m["name"] + (f" {m['site']}" if m["site"] and _norm_name(m["site"]) != _norm_name(m["name"]) else "")
        est.append({**prov, "id": eid, "corporate_number": m["corp"], "name": name, "address": m["address"], "ward": m["ward"],
                    "lat": round(m["lat"], 6), "lon": round(m["lon"], 6), "geocode_level": m["level"], "jsic_code": m["jsic"],
                    "employee_band": _band(m["employees"]), "employees": m["employees"],
                    "employees_basis": m["emp_basis"] if m["employees"] is not None else None, "is_hq": bool(m["is_hq"]),
                    **({"industry_evidence": INFERRED, "inference_note": m["note"]} if m.get("inferred") else {})})
        m["id"] = eid
        got: dict[str, dict] = {}
        # 6.5節の優先順:調査 → 名簿・自社Web → 産業分類からの推定。手入力の記載を最優先にする
        for cid in m.get("caps", []):
            got[cid] = {**prov, "evidence": m["evidence"], "equipment": m.get("equipment")}
        for std in m.get("certs", []):
            certs.append({**prov, "establishment_id": eid, "standard": std, "scope": ""})
        text = ""
        if m["corp"] in basic:
            text = _nfkc(basic[m["corp"]]["事業概要"])
        for cid, pat in KEYWORDS.items():
            if text and cid not in got and re.search(pat, text):
                got[cid] = {"source_id": "gbizinfo", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "reported", "evidence": "名簿"}
        major = m["jsic"] if m["jsic"] and m["jsic"] != "E" else None
        if major in clean and clean[major] not in got:
            got[clean[major]] = {"source_id": "prtr", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "estimated", "evidence": "産業分類からの推定"}
        for cid, g in got.items():
            caps.append({"equipment": None, **g, "establishment_id": eid, "capability_id": cid, "capacity_hours_per_year": None})

    stats["establishments"] = len(est)
    stats["inferred_establishments"] = sum(1 for e in est if e.get("industry_evidence") == INFERRED)
    stats["inferred_with_capability"] = len({c["establishment_id"] for c in caps if c["evidence"] == INFERRED})
    stats["by_source"] = dict(Counter("+".join(sorted(m["srcs"])) for m in merged.values()))
    stats["geocode_levels"] = dict(Counter(e["geocode_level"] for e in est))
    stats["evidence"] = dict(Counter(c["evidence"] for c in caps))
    stats["with_capability"] = len({c["establishment_id"] for c in caps})
    stats["capability_counts"] = dict(Counter(c["capability_id"] for c in caps))
    stats["employees_basis"] = dict(Counter(m["emp_basis"] if m["employees"] is not None else "不明" for m in merged.values()))
    stats["by_ward"] = dict(Counter(e["ward"] for e in est))

    # 法人活動(補助金・特許・調達・表彰・認定)
    corps = {e["corporate_number"] for e in est if e["corporate_number"]}
    gp = {"source_id": "gbizinfo", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "official"}
    acts: list[dict] = []
    for r in _read(DL / f"{rid}_Hojokinjoho.csv"):
        if r["法人番号"] in corps:
            acts.append({**gp, "corporate_number": r["法人番号"], "type": "補助金", "title": r["名称"], "date": _date(r["証明日"]), "amount": _int(r["金額"])})
    # 特許は件数が多いので、法人・出願年ごとに1レコードへまとめる(count に件数)
    seen = set()
    pat: Counter = Counter()
    for r in _read(DL / f"{rid}_Tokkyojoho.csv"):
        k = (r["法人番号"], r["登録番号"])
        if r["法人番号"] in corps and r["特許/意匠/商標"] == "特許" and k not in seen:
            seen.add(k)
            pat[(r["法人番号"], (_date(r["出願年月日"]) or "")[:4])] += 1
    for (corp, year), n in sorted(pat.items()):
        acts.append({**gp, "corporate_number": corp, "type": "特許", "title": f"登録特許 {n}件({year + '年出願' if year else '出願年不明'})",
                     "date": None, "amount": None, "count": n})
    for r in _read(DL / f"{rid}_Chotatsujoho.csv"):
        if r["法人番号"] in corps:
            acts.append({**gp, "corporate_number": r["法人番号"], "type": "調達", "title": f"{r['件名']}({r['組織名']})", "date": _date(r["受注日"]), "amount": _int(r["落札価格"])})
    for r in _read(DL / f"{rid}_Hyoshojoho.csv"):
        if r["法人番号"] in corps:
            acts.append({**gp, "corporate_number": r["法人番号"], "type": "表彰", "title": r["名称"], "date": _date(r["証明日"]), "amount": None})
    for r in _read(DL / f"{rid}_TodokedeNinteijoho.csv"):
        if r["法人番号"] in corps:
            acts.append({**gp, "corporate_number": r["法人番号"], "type": "認定", "title": f"{r['名称']}({r['発行元']})", "date": _date(r["証明日"]), "amount": None})
    stats["activities"] = {t: sum(a.get("count", 1) for a in acts if a["type"] == t) for t in ("補助金", "特許", "調達", "表彰", "認定")}
    return {"establishments": est, "establishment_capabilities": caps, "certifications": certs, "corporate_activities": acts}


def _town_key(ward: str, name: str) -> tuple[str, str]:
    s = _nfkc(name)
    s = re.sub(r"(\d+)丁目", lambda m: kanji_num(int(m.group(1))) + "丁目", s)
    return ward, s.replace("ケ", "ヶ")


def build_area_stats(region: Region, towns: gpd.GeoDataFrame, stats: dict) -> list[dict]:
    out: list[dict] = []
    # 町丁別(経済センサス 町丁・大字別集計、産業大分類)
    tp = {"source_id": "estat_census_2021_town", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "official"}
    code_of = {_town_key(w, n): c for w, n, c in zip(towns.ward, towns.name, towns.area_code)}
    agg: dict[str, list] = {}
    total = matched = 0
    unmatched: list[str] = []
    for code, ward in region.wards.items():
        p = RAW / "estat_census_town" / f"tblT001167C{code}.txt"
        if not p.exists():
            continue
        with p.open(encoding="cp932", newline="") as f:
            rows = list(csv.reader(f))
        head = rows[1]
        i_est, i_emp = head.index("E_製造業"), head.index("男女計E_製造業")
        for r in rows[2:]:
            if not r[3]:
                continue  # 区の合計行
            total += 1
            ac = code_of.get(_town_key(ward, r[3]))
            if not ac:
                unmatched.append(ward + r[3])
                continue
            matched += 1
            a = agg.setdefault(ac, [r[3], 0, 0])
            a[1] += _int(r[i_est]) or 0
            a[2] += _int(r[i_emp]) or 0
    for ac, (name, n, emp) in agg.items():
        out.append({**tp, "area_code": ac, "area_name": name, "area_level": "町丁", "year": 2021, "jsic_code": "E",
                    "establishments": n, "employees": emp, "shipments_jpy": None, "value_added_jpy": None})
    stats["town_rows"], stats["town_matched"], stats["town_unmatched"] = total, matched, unmatched[:30]
    stats["town_with_boundary"] = len(towns)

    # 市・区・全国(e-Stat API、産業小分類まで)
    cp = {"source_id": "estat_census_2021_city", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "official"}
    from pipeline.fetch.estat_api import TABLE_EMPLOYEES, TABLE_ESTABLISHMENTS, areas_of, stats_data
    try:
        de, dm = stats_data(TABLE_ESTABLISHMENTS, areas_of(region)), stats_data(TABLE_EMPLOYEES, areas_of(region))
    except Exception as e:  # キーが無い・通信できない場合は該当レイヤーを未取得にする
        stats["estat_api_error"] = str(e)
        return out
    # 「市」は対象地域全体を指す(大田区では区全体)。区のコードが地域全体と同じ場合は、製造業計だけ「区」の行も出す
    level = {"00000": ("全国", "全国"), **{k: ("区", v) for k, v in region.wards.items()}, region.city_code: ("市", region.name)}
    num = lambda v: None if v is None or v != v else v  # noqa: E731  秘匿・該当なし(NaN)は null
    emp = {(r.area, r.cat01): num(r.value) for r in dm.itertuples()}
    for r in de.itertuples():
        code = r.cat01
        if not (code == "E" or (code[:2].isdigit() and "09" <= code[:2] <= "32") or code == "391"):
            continue
        lv, name = level[r.area]
        out.append({**cp, "area_code": r.area, "area_name": name, "area_level": lv, "year": 2021, "jsic_code": code,
                    "establishments": num(r.value), "employees": emp.get((r.area, code)), "shipments_jpy": None, "value_added_jpy": None})
        if code == "E" and r.area == region.city_code and r.area in region.wards:
            out.append({**out[-1], "area_level": "区", "area_name": region.wards[r.area]})
    stats["census_city_E"] = next((x["establishments"] for x in out if x["area_level"] == "市" and x["jsic_code"] == "E"), None)
    try:
        out += build_mfg_stats(region, stats)
    except Exception as e:  # 取得できなければ、出荷額・付加価値額の行を出さない(推測で埋めない)
        stats["estat_mfg_error"] = str(e)
    return out


MFG_SOURCE = "estat_kkj_2025_mfg"


def _mfg_value(raw: str | None, unit: int) -> tuple[float | None, bool]:
    """統計表の値 → (数値, 秘匿か)。秘匿「X」は null にして秘匿の印を返す。該当なし「-」などの記号と欠損も null(秘匿ではない)。"""
    from pipeline.fetch.estat_api import SUPPRESSED
    s = (raw or "").strip()
    if s == SUPPRESSED:
        return None, True
    if re.fullmatch(r"-?\d+(\.\d+)?", s):
        v = float(s) * unit
        return (int(v) if v == int(v) else v), False
    return None, False


def build_mfg_stats(region: Region, stats: dict) -> list[dict]:
    """産業中分類別の製造品出荷額等と付加価値額(経済構造実態調査 製造業事業所調査)。

    市区町村別の表にあるのは粗付加価値額で、付加価値額は都道府県・政令指定都市別の表にしか無い。
    2つを別の項目(gross_value_added_jpy、value_added_jpy)に入れ、公表されていない組み合わせは null のままにする。
    秘匿(X)は null にし、どの項目が秘匿かを suppressed に残す。秘匿を他の値から逆算したり按分したりはしない。
    """
    from pipeline.fetch.estat_api import MFG_YEAR, TABLE_MFG_CITY, TABLE_MFG_PREF, mfg_table
    prov = {"source_id": MFG_SOURCE, "retrieved_at": TODAY, "is_synthetic": False, "confidence": "official"}
    y = str(MFG_YEAR)
    out: dict[tuple, dict] = {}

    def put(area_code, area_name, level, jsic, items, unit, mapping):
        row = out.setdefault((level, area_code, jsic), {
            **prov, "area_code": area_code, "area_name": area_name, "area_level": level, "year": MFG_YEAR, "jsic_code": jsic,
            "establishments": None, "employees": None, "shipments_jpy": None, "value_added_jpy": None, "gross_value_added_jpy": None, "suppressed": []})
        for label, (field, u) in mapping.items():
            raw = next((v for k, v in items.items() if k.startswith(label)), None)
            if raw is None:
                continue
            val, secret = _mfg_value(raw, unit if u else 1)
            if secret and field not in row["suppressed"]:
                row["suppressed"].append(field)
            if val is not None:
                row[field] = val

    # 市区町村別(万円):分類名は「2024000000_2024_13111_大田区_24_金属製品製造業」
    codes = {region.city_code: ("市", region.name), **{c: ("区", n) for c, n in region.wards.items() if c != region.city_code}}
    city_map = {"事業所数_合計": ("establishments", 0), "従業者数": ("employees", 0), "製造品出荷額等": ("shipments_jpy", 1), "粗付加価値額": ("gross_value_added_jpy", 1)}
    pat = re.compile(rf"^\d+_{y}_(\d+)_[^_]+_(\d\d)_")
    for r in mfg_table(TABLE_MFG_CITY, lambda n: bool((m := pat.match(n)) and (m.group(1) in codes or m.group(1) == "00"))):
        area, jsic = pat.match(r["name"]).groups()
        level, name = ("全国", "全国") if area == "00" else codes[area]
        put("00000" if area == "00" else area, name, level, "E" if jsic == "00" else jsic, r["items"], 10_000, city_map)

    # 都道府県・政令指定都市別(百万円):分類名は「2024000000_2024_24_金属製品製造業_67_川崎市」。地域は名称で照合する
    pref_map = {"事業所数": ("establishments", 0), "従業者数": ("employees", 0), "製造品出荷額等": ("shipments_jpy", 1), "付加価値額": ("value_added_jpy", 1)}
    pat2 = re.compile(rf"^\d+_{y}_(\d\d)_.+_\d+_([^_]+)$")
    target = {"全国計": ("00000", "全国", "全国"), region.name: (region.city_code, region.name, "市")}
    for r in mfg_table(TABLE_MFG_PREF, lambda n: bool((m := pat2.match(n)) and m.group(2) in target)):
        jsic, aname = pat2.match(r["name"]).groups()
        code, name, level = target[aname]
        put(code, name, level, "E" if jsic == "00" else jsic, r["items"], 1_000_000, pref_map)

    rows = [{**r, "suppressed": sorted(r["suppressed"])} for _, r in sorted(out.items(), key=lambda kv: (["全国", "市", "区"].index(kv[0][0]), kv[0][1], kv[0][2] != "E", kv[0][2]))]
    mine = [r for r in rows if r["area_level"] != "全国"]
    stats["mfg_rows"] = len(rows)
    stats["mfg_rows_local"] = len(mine)
    stats["mfg_suppressed_rows"] = sum(1 for r in mine if r["suppressed"])
    stats["mfg_city_E"] = next(({k: r[k] for k in ("establishments", "employees", "shipments_jpy", "value_added_jpy", "gross_value_added_jpy")} for r in mine if r["area_level"] == "市" and r["jsic_code"] == "E"), None)
    stats["mfg_city_suppressed"] = [r["jsic_code"] for r in mine if r["area_level"] == "市" and r["suppressed"]]
    return rows


def build_zones(region: Region, stats: dict) -> dict:
    feats: list[dict] = []
    kp = {"source_id": "ksj", "retrieved_at": TODAY, "is_synthetic": False, "confidence": "official"}
    a29 = RAW / "ksj" / "A29" / f"A29-19_{region.city_code}.shp"
    # 用途地域(A29)の利用条件は市区町村ごとに違う。公開してよいと確認できた地域だけ配信ファイルに入れる。
    # 手元だけで見る場合は KID_INCLUDE_RESTRICTED=1 を付けて実行する(その出力は公開しないこと)
    restricted = os.environ.get("KID_INCLUDE_RESTRICTED") == "1"
    stats["zones_withheld"] = a29.exists() and not region.zones_redistributable and not restricted
    if a29.exists() and (region.zones_redistributable or restricted):
        g = gpd.read_file(a29)
        g = g[g["A29_005"].isin(["工業地域", "工業専用地域", "準工業地域"])].to_crs(6677)
        g["geometry"] = g.geometry.buffer(0)
        d = g.dissolve(by="A29_005").reset_index().explode(index_parts=False).reset_index(drop=True)
        d = d[d.geometry.area > 5000]
        area = d.geometry.area
        d["geometry"] = d.geometry.simplify(10, preserve_topology=True)
        d = d.to_crs(4326)
        for i, (row, a) in enumerate(zip(d.itertuples(), area), 1):
            feats.append({"type": "Feature", "geometry": json.loads(gpd.GeoSeries([row.geometry]).to_json())["features"][0]["geometry"],
                          "properties": {**kp, "id": f"yoto-{i:03d}", "category": "用途地域", "name": row.A29_005,
                                         "attributes": {"面積ha": round(a / 10000, 1), "年度": 2019, "利用条件": region.zones_note}}})
    # 工業用地(L05)は使用許諾が「非商用」で複製物の再配布ができないため、配信ファイルには入れない。
    # 手元だけで見る場合は環境変数 KID_INCLUDE_L05=1 を付けて実行する(その出力は公開しないこと)
    l05 = RAW / "ksj" / "L05" / "L05-1-09_14-g_IndustrialComplex.shp"
    if l05.exists() and os.environ.get("KID_INCLUDE_L05") == "1":
        g = gpd.read_file(l05, encoding="cp932")
        g = g[g["L05_003"].astype(str).str.startswith(region.city_code[:4])]
        if g.crs is None:
            g = g.set_crs(4612)  # 平成21年度データは日本測地系2000の緯度経度
        g = g.to_crs(4326)
        for i, row in enumerate(g.itertuples(), 1):
            feats.append({"type": "Feature", "geometry": json.loads(gpd.GeoSeries([row.geometry]).to_json())["features"][0]["geometry"],
                          "properties": {**kp, "id": f"l05-{i:03d}", "category": "工業用地", "name": str(row.L05_002),
                                         "attributes": {"所在": str(row.L05_004), "年度": 2009}}})
    stats["zones"] = dict(Counter(f["properties"]["category"] for f in feats))
    return {"type": "FeatureCollection", "features": feats}
