"""品質レポート docs/data-quality.md を出力する(9章 手順11)。"""
from __future__ import annotations

import datetime as dt

from pipeline.common import DOCS


def _pct(a, b) -> str:
    return f"{a / b:.1%}" if b else "—"


def _region_section(region, st: dict, L: list[str]) -> None:
    loc = region.local_label
    n = st.get("establishments", 0)
    census = st.get("census_city_E")
    lv = st.get("geocode_levels", {})
    ok = sum(v for k, v in lv.items() if k in ("番地", "街区", "町丁"))
    ev = st.get("evidence", {})
    a = L.append
    a(f"## {region.name}")
    a("")
    a("### 1. カバー率")
    a("")
    a("| 項目 | 値 |")
    a("| --- | --- |")
    a(f"| 掲載している{loc}事業所 | {n:,} 件 |")
    a(f"| 令和3年経済センサス‐活動調査の{loc}製造業事業所数 | {int(census):,} 件 |" if census else f"| 経済センサスの{loc}製造業事業所数 | データ未取得 |")
    a(f"| カバー率 | **{_pct(n, census)}** |")
    a(f"| うち能力カテゴリが1つ以上付いた事業所 | {st.get('with_capability', 0):,} 件(掲載の {_pct(st.get('with_capability', 0), n)}、経済センサス比 {_pct(st.get('with_capability', 0), census)}) |")
    a("")
    a(f"カバー率が低い理由は、公開データで業種が分かる法人が少ないため。gBizINFOで事業種目が入っているのは{loc}法人の {_pct(st.get('gbiz_industry_filled', 0), st.get('houjin_active', 0))} で、")
    a(f"業種が分からない法人は仕様(9章 手順5)どおり対象から外している。供給能力の集計値は{loc}の実力を大きく下回るので、")
    a("ギャップ額や充足率を実態として読まないこと。名簿や独自調査(`data/manual`)を入れるとここが改善する。")
    a("")
    ie, ic, ib = st.get("inferred_establishments", 0), st.get("inferred_with_capability", 0), st.get("inferred_by_rule", {})
    a(f"掲載のうち **{ie:,} 件({_pct(ie, n)})は「公開データからの推定」**。事業種目が空の法人を、gBizINFO の認定・特許から製造業と推定したもの(`docs/decisions.md` 判断49)。")
    a(f"推定を除いた掲載は {n - ie:,} 件(カバー率 {_pct(n - ie, census)})。ルール別の法人数(重複あり):"
      f"A 認定 {ib.get('A', 0)}、B 特許・加工方法 {ib.get('B', 0)}、C 特許・製品 {ib.get('C', 0)}。能力カテゴリが付くのはルールBの {ic} 件だけ。")
    a("推定には、開発だけの会社や工場が域外にある会社が混じる。画面では破線のマーカーと「推定」のバッジで区別し、フィルタで外せる。")
    a("")
    a("### 2. ソース別の件数")
    a("")
    a("| 手順 | 内容 | 件数 |")
    a("| --- | --- | --- |")
    a(f"| 1 | 法人番号公表サイト:{region.name}に所在する現存法人 | {st.get('houjin_active', 0):,} |")
    a(f"| 2 | うち gBizINFO 基本情報と結合できた法人 | {st.get('gbiz_matched', 0):,} |")
    a(f"| 2 | うち 事業種目(業種)が入っている法人 | {st.get('gbiz_industry_filled', 0):,}({_pct(st.get('gbiz_industry_filled', 0), st.get('houjin_active', 0))}) |")
    a(f"| 2 | うち 従業員数が入っている法人 | {st.get('gbiz_employees_filled', 0):,}({_pct(st.get('gbiz_employees_filled', 0), st.get('houjin_active', 0))}) |")
    a(f"| 5 | 事業種目が製造業の{loc}登記法人 | {st.get('gbiz_manufacturing_local', 0):,} |")
    a(f"| 5 | 事業種目が製造業で、域外登記・{loc}に事業所がある法人 | {st.get('gbiz_manufacturing_external', 0):,} |")
    a(f"| 3 | PRTR届出の{loc}製造事業所 | {st.get('prtr_manufacturing_sites', 0):,} |")
    a(f"| 3 | `data/manual/establishments.csv`(名簿・調査の手入力) | {st.get('manual_list_rows', 0):,}{'(未入力)' if not st.get('manual_list_rows') else ''} |")
    a(f"| 5 | 業種不明だが、認定・特許から製造業と推定して掲載した法人(判断49) | {st.get('inferred_corps', 0):,} |")
    a(f"| 5 | 業種不明で除外した法人 | {st.get('excluded_unknown_industry', 0):,} |")
    a(f"| 5 | 製造業以外の業種で除外した法人 | {st.get('excluded_non_manufacturing', 0):,} |")
    a(f"| 4 | 名寄せで統合したレコード | {st.get('dedupe_merged', 0):,}(法人番号なし {st.get('dedupe_no_number', 0)} 件)。判断は `data/processed/{region.id}/dedupe_log.csv` |")
    a("")
    a("掲載事業所の出どころ:" + "、".join(f"{k} {v}件" for k, v in sorted(st.get("by_source", {}).items())))
    a("")
    a("区別:" + "、".join(f"{k} {v}件" for k, v in sorted(st.get("by_ward", {}).items(), key=lambda x: -x[1])))
    a("")
    a("### 3. ジオコーディング")
    a("")
    a("国土交通省の位置参照情報(街区レベル・大字町丁目レベル)と手元で照合している。外部サービスへの照会はしていない。")
    a("")
    a("| 一致レベル | 件数 | 割合 |")
    a("| --- | --- | --- |")
    for k in ("番地", "街区", "町丁", "区"):
        if k in lv or k != "番地":
            a(f"| {k} | {lv.get(k, 0):,} | {_pct(lv.get(k, 0), n)} |")
    a(f"| **町丁レベル以上** | {ok:,} | **{_pct(ok, n)}**(基準 95%超) |")
    a("")
    a("### 4. 能力付与の根拠別件数")
    a("")
    a("| 根拠 | 件数 |")
    a("| --- | --- |")
    for k in ("調査", "名簿", "自社Web", "産業分類からの推定", "公開データからの推定"):
        a(f"| {k} | {ev.get(k, 0):,} |")
    a("")
    a("- 「名簿」は gBizINFO の事業概要の記載に、加工方法を直接示す語(溶接、板金、金型など)がある場合だけ付けている。")
    a("- 「産業分類からの推定」は、PRTR届出の業種(中分類)に属する小分類がすべて同じ能力に対応する場合だけ付けている。")
    a("  金属製品、一般機械、電気機械などは複数の能力にまたがるため付けていない。")
    a("- 「公開データからの推定」は、加工方法の登録特許(FI分類)を2件以上、かつ登録特許の25%以上持つ法人に付けている(判断49のルールB)。")
    a("  加工を請け負う会社のほか、その加工の装置を作る会社にも付く。")
    a("- gBizINFOの事業種目は大分類(E:製造業)までで、小分類は分からない。")
    a("")
    a("能力別:" + "、".join(f"{k} {v}" for k, v in sorted(st.get("capability_counts", {}).items(), key=lambda x: -x[1])))
    a("")
    a("### 産業中分類別の製造品出荷額等・付加価値額")
    a("")
    if st.get("estat_mfg_error") or not st.get("mfg_rows"):
        a(f"データ未取得({st.get('estat_mfg_error', '行なし')})。")
    else:
        e = st.get("mfg_city_E") or {}
        oku = lambda v: "公表なし" if v is None else f"{v / 1e8:,.0f} 億円"  # noqa: E731
        a("2025年経済構造実態調査(製造業事業所調査)の2024年実績。個人経営の事業所と法人以外の団体の事業所は対象外。")
        a("")
        a("| 項目 | 値 |")
        a("| --- | --- |")
        a(f"| {loc}の行数(地域全体と区、製造業計と中分類) | {st.get('mfg_rows_local', 0):,} |")
        a(f"| うち金額が秘匿(X)の行 | {st.get('mfg_suppressed_rows', 0):,} |")
        a(f"| {region.name}全体で秘匿の中分類 | {'、'.join(st.get('mfg_city_suppressed', [])) or 'なし'} |")
        a(f"| {region.name} 製造業計の事業所数・従業者数 | {e.get('establishments', 0):,} 事業所・{e.get('employees', 0):,} 人 |")
        a(f"| {region.name} 製造品出荷額等 | {oku(e.get('shipments_jpy'))} |")
        a(f"| {region.name} 付加価値額 | {oku(e.get('value_added_jpy'))} |")
        a(f"| {region.name} 粗付加価値額 | {oku(e.get('gross_value_added_jpy'))} |")
        a("")
        a("秘匿の値は null のままにし、`suppressed` に項目名を残している。合計からの逆算や按分はしていない。")
    a("")
    a("### 5. 従業者数の出どころ")
    a("")
    a("| 出どころ | 事業所数 |")
    a("| --- | --- |")
    for k, v in sorted(st.get("employees_basis", {}).items(), key=lambda x: -x[1]):
        a(f"| {k} | {v:,} |")
    a("")
    a("厚生年金の被保険者数は、本社で一括して適用を受けている法人では全社の人数になる。")
    a("事業所単位の従業者数としては過大になることがあり、画面の事業所詳細に出どころを併記している。")
    a("")
    a("### 6. 地域統計と地理データ")
    a("")
    a(f"- 町丁別統計(経済センサス 町丁・大字別):{st.get('town_rows', 0)} 行のうち {st.get('town_matched', 0)} 行を2020年国勢調査の町丁境界({st.get('town_with_boundary', 0)} 区画)と名称で結合。")
    um = st.get("town_unmatched", [])
    if um:
        a(f"  結合できなかった行:{'、'.join(um)}(境界データより後の住居表示の変更と、町丁に割り振れない「その他」)")
    if st.get("estat_api_error"):
        a(f"- e-Stat API:取得失敗({st['estat_api_error']})。特化係数と区別従業者数は「データ未取得」")
    else:
        a(f"- {region.name}・全国の産業小分類別の事業所数と従業者数:e-Stat API(統計表 0004005687、0004005688)から取得。")
    z = st.get("zones", {})
    if st.get("zones_withheld"):
        a(f"- 用途地域:公開版に載せていない({region.zones_note})。工業用地・土地利用転換エリアはデータ未取得。")
    else:
        a(f"- 用途地域(工業・工業専用・準工業):{z.get('用途地域', 0)} 区画({region.zones_note})。工業用地(L05)は使用許諾が非商用・再配布不可のため公開版に載せていない。土地利用転換エリアはデータ未取得。")
    ac = st.get("activities", {})
    a("- 法人活動(gBizINFO、掲載事業所の法人分):" + "、".join(f"{k} {v:,}件" for k, v in ac.items()))
    a("- 出荷額・付加価値額は取得していない(項目は空)。")
    a("")


def write_report(report: list) -> None:
    """report は (Region, stats) の並び。地域ごとに節を分けて1つのファイルに出す。"""
    L: list[str] = ["# データ品質レポート", "",
                    f"`make data` が自動で出力する。最終出力:{dt.datetime.now().isoformat(timespec='seconds')}", "",
                    "対象地域:" + "、".join(r.name for r, _ in report), ""]
    for region, st in report:
        _region_section(region, st, L)
    DOCS.mkdir(parents=True, exist_ok=True)
    (DOCS / "data-quality.md").write_text("\n".join(L), encoding="utf-8")
