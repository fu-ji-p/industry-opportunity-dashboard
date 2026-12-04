"""config/themes/*.yaml を展開して、画面が読む JSON にする(9章 手順10)。

YAML では書きやすさのために省略形を許している。ここで 6.3 節のレコード形へ展開する。
"""
from __future__ import annotations

from pathlib import Path

import yaml

PROV_KEYS = ("source_id", "retrieved_at", "is_synthetic", "confidence", "source_note", "source_url")


def _prov(defaults: dict, row: dict) -> dict:
    p = {k: defaults[k] for k in PROV_KEYS if k in defaults}
    p.update({k: row[k] for k in PROV_KEYS if k in row})
    p["retrieved_at"] = str(p["retrieved_at"])
    if p.get("is_synthetic") and p.get("confidence") != "sample":
        raise ValueError(f"合成データは confidence=sample にする: {row}")
    return p


def _body(row: dict, drop: tuple[str, ...] = ()) -> dict:
    return {k: v for k, v in row.items() if k not in PROV_KEYS and k not in drop}


def expand_theme(path: Path) -> dict:
    y = yaml.safe_load(path.read_text(encoding="utf-8"))
    d = y.get("defaults", {})
    tid = y["theme"]["id"]
    leaf_ids = [c["id"] for c in y["components"] if not any(o.get("parent_id") == c["id"] for o in y["components"])]

    actors = [{**_prov(d, r), **_body(r), "theme_id": tid} for r in y["actors"]]
    products = [{**_prov(d, r), **_body(r), "theme_id": tid} for r in y["products"]]
    plans = []
    for r in y["demand_plans"]:
        for year, units in r["units"].items():
            plans.append({**_prov(d, r), "actor_id": r["actor_id"], "product_id": r["product_id"], "year": int(year), "units": units})
    components = []
    for r in y["components"]:
        b = _body(r)
        b.setdefault("qty_per_parent", 1)
        b.setdefault("unit_price_jpy", None)
        b.setdefault("learning_rate", None)
        components.append({**_prov(d, r), **b})
    bom = [{**_prov(d, r), **_body(r)} for r in y["bom"]]
    procs = []
    for r in y["process_requirements"]:
        for cap, hours in r["hours"].items():
            procs.append({**_prov(d, r), "component_id": r["component_id"], "capability_id": cap, "hours_per_unit": hours})
    captive: dict[tuple[str, str], dict] = {}
    for r in y.get("captive_shares", []):
        targets = [r["component_id"]] if r.get("component_id") else leaf_ids
        for c in targets:
            captive[(r["actor_id"], c)] = {**_prov(d, r), "actor_id": r["actor_id"], "component_id": c, "share": r["share"]}
    tiers: dict[tuple[str, str], dict] = {}
    for r in y.get("sourcing_tiers", []):
        targets = leaf_ids if r["component_id"] == "*" else [r["component_id"]]
        for c in targets:
            for t in ("市内", "周辺圏", "国内", "海外"):
                tiers.pop((c, t), None)
            for t, share in r["shares"].items():
                tiers[(c, t)] = {**_prov(d, r), "component_id": c, "tier": t, "share": share}
    return {
        "theme": y["theme"], "period": y["period"], "actors": actors, "products": products, "demand_plans": plans,
        "components": components, "bom": bom, "process_requirements": procs,
        "captive_shares": list(captive.values()), "sourcing_tiers": list(tiers.values()),
        "scenarios": y["scenarios"], "facility_hints": y.get("facility_hints", []),
    }
