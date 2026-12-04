"""パイプラインの単体テスト(ネットワークを使わないもの)。"""
from __future__ import annotations

import yaml

from pipeline.build.theme import expand_theme
from pipeline.common import CONFIG, OUT, RAW, SYNTHETIC, load_regions, read_json, region


def test_capabilities_have_14_categories_and_string_codes():
    caps = yaml.safe_load((CONFIG / "capabilities.yaml").read_text(encoding="utf-8"))["capabilities"]
    assert len(caps) == 14
    assert len({c["id"] for c in caps}) == 14
    for c in caps:
        assert all(isinstance(x, str) and len(x) == 3 and x.isdigit() for x in c["jsic_codes"]), c["id"]


def test_scoring_weights_sum_to_one():
    w = yaml.safe_load((CONFIG / "scoring.yaml").read_text(encoding="utf-8"))["weights"]
    assert abs(sum(w.values()) - 1) < 1e-9


def test_every_theme_expands_and_keeps_provenance():
    paths = sorted((CONFIG / "themes").glob("*.yaml"))
    assert paths
    for path in paths:
        t = expand_theme(path)
        for table in ("actors", "products", "demand_plans", "components", "bom", "process_requirements", "captive_shares", "sourcing_tiers"):
            assert t[table], f"{path.name}: {table} が空"
            for r in t[table]:
                assert {"source_id", "retrieved_at", "is_synthetic", "confidence"} <= r.keys()
                if r["is_synthetic"]:
                    assert r["confidence"] == "sample"
        ids = {c["id"] for c in t["components"]}
        assert all(r["component_id"] in ids for r in t["bom"] + t["process_requirements"] + t["captive_shares"] + t["sourcing_tiers"])


def test_hydrogen_theme_meets_phase1_size():
    t = expand_theme(CONFIG / "themes" / "hydrogen.yaml")
    parents = {c["parent_id"] for c in t["components"]}
    leaves = [c for c in t["components"] if c["id"] not in parents]
    assert (len(t["actors"]), len(t["products"]), len(leaves)) == (3, 3, 20)


def test_synthetic_supply_is_flagged():
    s = read_json(SYNTHETIC / "kawasaki" / "supply.json")
    assert len(s["establishments"]) == 500
    for rows in s.values():
        assert all(r["is_synthetic"] is True and r["confidence"] == "sample" for r in rows)
    # 合成の法人番号は実在しない形(先頭0)にしている
    assert all(e["corporate_number"].startswith("0") for e in s["establishments"])


def test_outputs_do_not_contain_api_keys():
    from pipeline.common import load_env

    secrets = [v for v in load_env().values() if len(v) >= 8]
    for path in OUT.rglob("*"):
        if path.is_file():
            text = path.read_text(encoding="utf-8", errors="ignore")
            assert not any(v in text for v in secrets), path


def test_geocoder_levels():
    import pytest
    if not (RAW / "isj" / "14" / "gaiku").exists():
        pytest.skip("位置参照情報が未取得")
    from pipeline.transform.geocode import Geocoder, split_ward
    kw = region("kawasaki")
    g = Geocoder(kw)
    ward, rest = split_ward("神奈川県川崎市中原区上小田中４丁目１番１号", kw)
    h = g.geocode(ward, rest)
    assert (ward, h.level, h.town) == ("中原区", "街区", "上小田中四丁目")
    assert 35.57 < h.lat < 35.60 and 139.62 < h.lon < 139.66
    assert g.geocode("川崎区", "扇町９９９９").level == "町丁"
    assert g.geocode("川崎区", "存在しない町１－１").level == "区"
    assert split_ward("東京都大田区蒲田１－１", kw)[0] is None


def test_region_address_rules():
    from pipeline.transform.geocode import split_ward
    kw, ota = region("kawasaki"), region("ota")
    assert split_ward("東京都大田区蒲田５丁目１３－１", ota) == ("大田区", "蒲田5丁目13-1")
    assert split_ward("大田区京浜島２－２－８", ota)[0] == "大田区"
    # 他の地域の住所や、途中に区名が出るだけの住所は拾わない
    assert split_ward("神奈川県川崎市川崎区扇町５－１", ota)[0] is None
    assert split_ward("東京都品川区大田区民センター前１－１", ota)[0] is None
    assert ota.ward_of_city("大田区") == "大田区" and ota.ward_of_city("川崎市川崎区") is None
    assert kw.ward_of_city("川崎市川崎区") == "川崎区" and kw.ward_of_city("大田区") is None


def test_geocoder_ota():
    import pytest
    if not (RAW / "isj" / "13" / "gaiku").exists():
        pytest.skip("位置参照情報(東京都)が未取得")
    from pipeline.transform.geocode import Geocoder, split_ward
    ota = region("ota")
    g = Geocoder(ota)
    ward, rest = split_ward("東京都大田区京浜島２丁目２－８", ota)
    h = g.geocode(ward, rest)
    assert (ward, h.town) == ("大田区", "京浜島二丁目") and h.level in ("街区", "町丁")
    assert 35.55 < h.lat < 35.59 and 139.74 < h.lon < 139.79


def test_clean_capability_mapping_is_unambiguous():
    from pipeline.transform.supply_real import clean_capability_by_major
    m = clean_capability_by_major()
    assert m["16"] == "chemical_materials" and m["31"] == "assembly"
    # 金属製品(24)は板金・プレス・溶接・表面処理・切削にまたがるので、中分類だけでは付けない
    assert "24" not in m and "18" not in m


def test_regions_index_matches_config():
    idx = read_json(OUT / "regions.json")
    assert [r["id"] for r in idx] == [r.id for r in load_regions()]
    for r in idx:
        assert (OUT / r["id"] / "supply.json").exists(), r["id"]


def test_real_output_has_no_synthetic_supply():
    seen: set[str] = set()
    for reg in load_regions():
        s = read_json(OUT / reg.id / "supply.json")
        ids = {e["id"] for e in s["establishments"]}
        assert not ids & seen, f"{reg.id}: 事業所idが他の地域と重なっている"
        seen |= ids
        if all(e["is_synthetic"] for e in s["establishments"]):
            continue  # 合成データでビルドした状態
        assert {e["ward"] for e in s["establishments"]} <= set(reg.ward_names)
        for table in ("establishments", "establishment_capabilities", "corporate_activities", "area_stats"):
            assert not any(r["is_synthetic"] for r in s[table]), table
        n = len(s["establishments"])
        ok = sum(1 for e in s["establishments"] if e["geocode_level"] != "区")
        assert ok / n > 0.95
        assert len(ids) == n


def test_inference_fi_parsing_and_process_mapping():
    from pipeline.transform import infer_manufacturing as im

    assert im._fi("B23K 26/00 A") == ("B23K", 26)
    assert im._fi("Ｂ２９Ｃ４５／１４") == ("B29C", 45)
    assert im._fi("") == ("", None)
    assert im._process_caps("B29C", 45) == {"plastic_molding"}
    assert im._process_caps("B29C", 33) == {"mold"}
    assert im._process_caps("B23K", 26) == set()  # レーザ加工一般は能力に数えない
    assert im._process_caps("B23B", 1) == {"machining"}
    assert "D" not in im.ADOPTED  # 補助金(サポイン・Go-Tech)は採用しない


def test_inferred_establishments_are_marked():
    """推定で載せた事業所は、確度 estimated・専用のソースID・根拠の説明を必ず持つ。能力の根拠も推定になる。"""
    for rid in ("kawasaki", "ota"):
        p = OUT / rid / "supply.json"
        if not p.exists():
            continue
        s = read_json(p)
        inferred = {e["id"] for e in s["establishments"] if e.get("industry_evidence")}
        for e in s["establishments"]:
            if e["id"] in inferred:
                assert e["industry_evidence"] == "公開データからの推定"
                assert e["source_id"] == "gbizinfo_inferred" and e["confidence"] == "estimated" and e["inference_note"]
            else:
                assert e["source_id"] != "gbizinfo_inferred"
        for c in s["establishment_capabilities"]:
            if c["source_id"] == "gbizinfo_inferred":
                assert c["evidence"] == "公開データからの推定" and c["establishment_id"] in inferred and c["confidence"] == "estimated"


def test_mfg_value_keeps_suppressed_as_null():
    from pipeline.transform.supply_real import _mfg_value

    assert _mfg_value("X", 10_000) == (None, True)       # 秘匿は null、秘匿の印あり
    assert _mfg_value("-", 10_000) == (None, False)      # 該当なしは null、秘匿ではない
    assert _mfg_value(None, 10_000) == (None, False)
    assert _mfg_value("63048147", 10_000) == (630481470000, False)   # 万円 → 円
    assert _mfg_value("-73629", 1_000_000) == (-73629000000, False)  # 付加価値額は負になることがある


def test_mfg_output_rows_in_real_data():
    """出荷額・付加価値額の行:秘匿は null で suppressed に載り、付加価値額と粗付加価値額を混ぜていない。"""
    from pipeline.transform.supply_real import MFG_SOURCE

    for rid in ("kawasaki", "ota"):
        p = OUT / rid / "supply.json"
        if not p.exists():
            continue
        rows = [r for r in read_json(p)["area_stats"] if r["source_id"] == MFG_SOURCE]
        if not rows:
            continue  # 合成データ、または API から取得できなかった場合
        assert all(r["year"] == 2024 and not r["is_synthetic"] and r["confidence"] == "official" for r in rows)
        assert len({(r["area_level"], r["area_code"], r["jsic_code"]) for r in rows}) == len(rows)
        for r in rows:
            for f in r["suppressed"]:
                assert r[f] is None
            if r["area_level"] == "区" or rid == "ota" and r["area_level"] == "市":
                assert r["value_added_jpy"] is None  # 区市町村の表には付加価値額が無い
        total = next(r for r in rows if r["area_level"] == "市" and r["jsic_code"] == "E")
        assert total["shipments_jpy"] > 0 and not total["suppressed"]
        # 秘匿を0として扱っていないこと:公表値だけの合計は製造業計を超えない
        parts = [r["shipments_jpy"] for r in rows if r["area_level"] == "市" and r["jsic_code"] != "E" and r["shipments_jpy"] is not None]
        assert sum(parts) <= total["shipments_jpy"] * 1.0001
