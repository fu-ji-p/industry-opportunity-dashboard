"""確認が必要な前提の一覧 docs/assumptions-to-review.md を出力する(10章 フェーズ5)。

テーマ定義(config/themes/*.yaml)を展開した結果から、confidence = sample のままのレコードを拾う。
"""
from __future__ import annotations

from collections import Counter

from pipeline.common import DOCS

TABLES = [
    ("actors", "需要家", lambda r, n: f"{r['name']}({r['type']}、{r['location']})"),
    ("products", "製品", lambda r, n: f"{r['name']}(単位 {r['unit']}、更新サイクル {r.get('replacement_cycle_years') or 'なし'} 年)"),
    ("demand_plans", "数量計画", None),
    ("components", "部品(単価・学習率・親1単位あたり数量)", lambda r, n: f"{r['name']}:数量 {r['qty_per_parent']}、単価 {r['unit_price_jpy']:,} 円、学習率 {r['learning_rate']}" if r.get("unit_price_jpy") else f"{r['name']}(中間階層)"),
    ("bom", "部品構成(製品1単位あたり)", lambda r, n: f"{n[r['product_id']]} ← {n[r['component_id']]} × {r['qty_per_unit']}"),
    ("process_requirements", "工程時間(1個あたり)", lambda r, n: f"{n[r['component_id']]}:{r['capability_id']} {r['hours_per_unit']} 時間"),
    ("captive_shares", "内製・系列比率", None),
    ("sourcing_tiers", "調達先の地域比率", None),
]
CONF = {"official": "公表値", "reported": "報道・公表資料", "estimated": "推定", "sample": "サンプル値"}


def write_assumptions(themes: list[dict]) -> None:
    L = ["# 確認が必要な前提の一覧", "",
         "`make data` / `make synthetic` がテーマ定義(`config/themes/*.yaml`)から自動で出力する。",
         "`confidence = sample`(サンプル値)のままの前提を、テーマごと・種類ごとに並べている。",
         "公表資料やヒアリングで確かめたら、YAMLの該当レコードに `is_synthetic: false`、`confidence`、`source_url`、`source_note` を書く。", ""]
    for t in themes:
        names = {r["id"]: r["name"] for r in t["actors"] + t["products"] + t["components"]}
        every = [r for key, _, _ in TABLES for r in t[key]]
        by_conf = Counter(r["confidence"] for r in every)
        L += [f"## {t['theme']['name']}(`{t['theme']['id']}`)", "",
              "前提の件数:" + "、".join(f"{CONF[k]} {v}" for k, v in by_conf.most_common()), ""]
        sourced = [(label, r) for key, label, _ in TABLES for r in t[key] if r["confidence"] != "sample"]
        if sourced:
            L += ["### 公表資料に基づく前提(出典あり)", "", "| 種類 | 内容 | 確度 | 出典 |", "| --- | --- | --- | --- |"]
            seen = set()
            for label, r in sourced:
                what = names.get(r.get("id")) or " / ".join(str(names.get(r.get(k), "")) for k in ("actor_id", "product_id", "component_id") if r.get(k))
                if "year" in r:
                    what += f" {r['year']}年 {r['units']}"
                row = f"| {label} | {what} | {CONF[r['confidence']]} | [{r.get('source_note') or '出典'}]({r.get('source_url')}) |" if r.get("source_url") else f"| {label} | {what} | {CONF[r['confidence']]} | {r.get('source_note', '')} |"
                if row not in seen:
                    seen.add(row)
                    L.append(row)
            L.append("")
        L += ["### サンプル値のままの前提", ""]
        for key, label, fmt in TABLES:
            rows = [r for r in t[key] if r["confidence"] == "sample"]
            L.append(f"#### {label}:{len(rows)} 件(全 {len(t[key])} 件)")
            L.append("")
            if not rows:
                continue
            if key == "demand_plans":
                agg: dict[tuple, list] = {}
                for r in rows:
                    agg.setdefault((r["actor_id"], r["product_id"]), []).append((r["year"], r["units"]))
                for (a, p), ys in agg.items():
                    L.append(f"- {names[a]} × {names[p]}:" + "、".join(f"{y}年 {u}" for y, u in sorted(ys)))
            elif key == "captive_shares":
                agg2: dict[tuple, list] = {}
                for r in rows:
                    agg2.setdefault((r["actor_id"], r["share"]), []).append(names[r["component_id"]])
                for (a, s), cs in agg2.items():
                    L.append(f"- {names[a]}:{s:.0%}(対象 {len(cs)} 部品{'' if len(cs) > 3 else ':' + '、'.join(cs)})")
            elif key == "sourcing_tiers":
                agg3: dict[str, list] = {}
                for r in rows:
                    agg3.setdefault(r["component_id"], []).append(f"{r['tier']} {r['share']:.0%}")
                pat: dict[str, list] = {}
                for c, v in agg3.items():
                    pat.setdefault("、".join(v), []).append(names[c])
                for v, cs in pat.items():
                    L.append(f"- {v}(市内分を除いた按分):{len(cs)} 部品{'' if len(cs) > 3 else '(' + '、'.join(cs) + ')'}")
            else:
                L += [f"- {fmt(r, names)}" for r in rows]
            L.append("")
        L += [f"#### シナリオ:{len(t['scenarios'])} 件", "",
              "シナリオ(倍率、立ち上がり年のずれ)は利用者が置く仮定で、出典を持たない。", ""]
    DOCS.mkdir(parents=True, exist_ok=True)
    (DOCS / "assumptions-to-review.md").write_text("\n".join(L), encoding="utf-8")
