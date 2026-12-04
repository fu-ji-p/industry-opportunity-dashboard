"""業種不明の法人のうち、gBizINFO の認定・特許・補助金から製造業と推定できるものを選ぶ。

判定ルールは docs/decisions.md の判断49。ここで選んだ法人は evidence =「公開データからの推定」として扱う。
確認用の一覧は `python -m pipeline.transform.infer_manufacturing` で data/processed/{地域id}/inferred_candidates.csv に出る。
"""
from __future__ import annotations

import csv
import re
import unicodedata
from collections import Counter, defaultdict

from pipeline.common import RAW, ROOT, Region, load_regions

csv.field_size_limit(1 << 30)
DL = RAW / "gbizinfo_dl"

# 共通条件:会社(株式会社 301、有限会社 302、合名 303、合資 304、合同 305)。学校法人、財団、独立行政法人、自治体などは対象外
COMPANY_TYPES = {"301", "302", "303", "304", "305"}

# ルールB:加工方法そのものを表す FI 分類 → 能力カテゴリ。(サブクラス, メイングループの集合 または None=全部)
PROCESS_FI: list[tuple[str, set[int] | None, str]] = [
    ("B23B", None, "machining"), ("B23C", None, "machining"), ("B23D", None, "machining"), ("B23F", None, "machining"),
    ("B23G", None, "machining"), ("B23H", None, "machining"), ("B24B", None, "machining"),
    ("B21D", {5, 7, 9, 11}, "sheet_metal"),               # 曲げ
    ("B21D", {22, 24, 26, 28, 31, 35}, "press"),           # 絞り、打抜き、プレス成形
    ("B21D", {37}, "mold"), ("B29C", {33}, "mold"), ("B22C", {9}, "mold"),   # 型
    ("B22D", None, "casting_forging"), ("B21J", None, "casting_forging"), ("B21K", None, "casting_forging"),
    ("B23K", {5, 9, 10, 11, 13, 15, 20, 23, 25, 28, 31, 33, 37}, "welding"),  # はんだ付(1, 3)、レーザ加工一般(26)、溶接材料(35)は除く
    ("C23C", None, "surface_treatment"), ("C25D", None, "surface_treatment"), ("C21D", None, "surface_treatment"), ("C23G", None, "surface_treatment"),
    ("B29C", {39, 41, 43, 45, 47, 48, 49, 51, 53, 55, 57, 59, 64, 70}, "plastic_molding"),  # 成形。接合(65)や内張り(63)は除く
    ("H05K", {3}, "pcb_assembly"),                         # プリント回路の製造
]
# 一度試して外した分類:B23P・B23Q(組立工具、工作機械の細部)、B05D(塗装方法。建築や電池の塗工が多い)、H05K 13(部品の搬送機)。
# これらは加工を請け負う能力ではなく、装置や工法の発明であることが多かった
PROCESS_MIN = 2      # ルールB:加工方法の登録特許がこの件数以上
PROCESS_SHARE = 0.25  # ルールB:かつ、その法人の登録特許に占める割合がこれ以上(特許の多い完成品メーカーを能力付与から外す)

# ルールC:物の製造と結び付きにくい分類(ソフトウェア、事業方法、医薬・バイオ、土木・建築、農業、教育・ゲームなど)
NON_PRODUCT_PREFIX = ("G06", "G16", "H04L", "H04W", "H04M", "A61K", "A61P", "A61Q", "C12", "C07K", "A01", "A23",
                      "A63F", "G09B", "G07F", "G10L", "E01", "E02", "E03", "E04", "E21")
PRODUCT_MIN = 5       # ルールC:登録特許の件数
PRODUCT_SHARE = 0.7   # ルールC:うち物の分類が占める割合

# ルールD:ものづくり基盤技術の研究開発を対象にした補助金(サポイン、Go-Tech)
MFG_SUBSIDY = re.compile(r"戦略的基盤技術高度化支援事業|成長型中小企業等研究開発支援事業")

RULES = {
    "A": "経営力向上計画認定の事業分野が「製造業」",
    "B": f"加工方法の登録特許が{PROCESS_MIN}件以上、かつ登録特許の{PROCESS_SHARE:.0%}以上",
    "C": f"登録特許が{PRODUCT_MIN}件以上で、物の分類が{PRODUCT_SHARE:.0%}以上",
    "D": "サポイン・Go-Tech の採択",
}
# 掲載に使うルール。D は試した結果、採用しない(判断49)。確認用の一覧にだけ出す
ADOPTED = ("A", "B", "C")


def _read(path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def _fi(code: str) -> tuple[str, int | None]:
    """「B23K 26/00 A」→ ("B23K", 26)。"""
    s = unicodedata.normalize("NFKC", code).strip()
    m = re.match(r"^([A-H]\d{2}[A-Z])\s*(\d+)?", s)
    return (m.group(1), int(m.group(2)) if m.group(2) else None) if m else ("", None)


def _process_caps(sub: str, group: int | None) -> set[str]:
    return {cap for s, groups, cap in PROCESS_FI if s == sub and (groups is None or group in groups)}


def infer(region: Region, exclude: set[str]) -> list[dict]:
    """対象地域に登記のある業種不明の会社を判定する。exclude は既に掲載している法人番号。

    返す辞書:corp, name, address, rules(該当ルールの並び), caps(ルールBで付く能力), patents, process_patents, product_share, detail,
    detail_by_rule(画面の根拠欄に出す、ルールごとの短い説明)
    """
    rid = region.id
    basic = {r["法人番号"]: r for r in _read(DL / f"{rid}_Kihonjoho.csv") if not r["登記記録の閉鎖等年月日"]}
    target = {n for n, r in basic.items() if not r["事業種目"] and r["組織種別"] in COMPANY_TYPES and n not in exclude}

    hit: dict[str, dict] = defaultdict(lambda: {"rules": [], "caps": Counter(), "detail": [], "by_rule": {}})

    for r in _read(DL / f"{rid}_TodokedeNinteijoho.csv"):
        if r["法人番号"] in target and r["名称"] == "経営力向上計画認定" and r["部門"].strip() == "製造業":
            h = hit[r["法人番号"]]
            if "A" not in h["rules"]:
                h["rules"].append("A")
                h["detail"].append(f"経営力向上計画認定(事業分野 製造業、{r['証明日'] or '日付なし'}、{r['発行元']})")
                h["by_rule"]["A"] = "経営力向上計画認定の事業分野が製造業"

    patents: dict[str, dict[str, dict]] = defaultdict(dict)
    for r in _read(DL / f"{rid}_Tokkyojoho.csv"):
        if r["法人番号"] in target and r["特許/意匠/商標"] == "特許":
            p = patents[r["法人番号"]].setdefault(r["登録番号"], {"fi": [], "title": r["発明の名称(等)/意匠に係る物品/表示用商標"]})
            p["fi"].append(_fi(r["特許_FI分類_コード値"]))
    for corp, ps in patents.items():
        cap_patents: Counter = Counter()
        proc_titles: list[str] = []
        product = 0
        subs: Counter = Counter()
        for p in ps.values():
            fis = [f for f in p["fi"] if f[0]]
            if not fis:
                continue
            caps = set().union(*[_process_caps(s, g) for s, g in fis])
            for c in caps:
                cap_patents[c] += 1
            if caps:
                proc_titles.append(p["title"])
            if sum(1 for s, _ in fis if not s.startswith(NON_PRODUCT_PREFIX)) * 2 >= len(fis):
                product += 1
            subs[fis[0][0]] += 1
        n = len(ps)
        share = product / n if n else 0
        info = {"patents": n, "process_patents": len(proc_titles), "product_share": share}
        if len(proc_titles) >= PROCESS_MIN and len(proc_titles) >= PROCESS_SHARE * n:
            h = hit[corp]
            h["rules"].append("B")
            h["caps"] = Counter({c: k for c, k in cap_patents.items() if k >= PROCESS_MIN} or dict(cap_patents.most_common(1)))
            h["detail"].append(f"加工方法の登録特許 {len(proc_titles)}件(例:{proc_titles[0][:30]})")
            h["by_rule"]["B"] = f"加工方法の登録特許 {len(proc_titles)}件(登録特許 {n}件中)"
            h.update(info)
        if n >= PRODUCT_MIN and share >= PRODUCT_SHARE:
            h = hit[corp]
            h["rules"].append("C")
            h["detail"].append(f"登録特許 {n}件、物の分類 {share:.0%}(多い分類:{'、'.join(s for s, _ in subs.most_common(3))})")
            h["by_rule"]["C"] = f"登録特許 {n}件、うち物の分類 {share:.0%}"
            h.update(info)

    for r in _read(DL / f"{rid}_Hojokinjoho.csv"):
        if r["法人番号"] in target and MFG_SUBSIDY.search(r["名称"]):
            h = hit[r["法人番号"]]
            if "D" not in h["rules"]:
                h["rules"].append("D")
                h["detail"].append("補助金:" + re.sub(r"\s+", "", r["名称"])[:60])

    out = []
    for corp, h in sorted(hit.items()):
        b = basic[corp]
        out.append({"corp": corp, "name": b["商号または名称"], "address": b["登記住所"], "rules": sorted(h["rules"]),
                    "caps": sorted(h["caps"]), "patents": h.get("patents", len(patents.get(corp, {}))),
                    "process_patents": h.get("process_patents", 0), "product_share": h.get("product_share"), "detail": " / ".join(h["detail"]),
                    "detail_by_rule": h["by_rule"]})
    return out


def main() -> None:
    import json
    for region in load_regions():
        sp = ROOT / "apps" / "web" / "public" / "data" / region.id / "supply.json"
        listed = {e["corporate_number"] for e in json.loads(sp.read_text(encoding="utf-8"))["establishments"] if e["corporate_number"] and e.get("industry_evidence") != "公開データからの推定"}
        cands = infer(region, listed)
        d = ROOT / "data" / "processed" / region.id
        d.mkdir(parents=True, exist_ok=True)
        with (d / "inferred_candidates.csv").open("w", encoding="utf-8-sig", newline="") as f:
            w = csv.writer(f)
            w.writerow(["ルール", "法人番号", "名称", "登記住所", "登録特許", "うち加工方法", "物の分類の割合", "付与する能力", "根拠"])
            for c in cands:
                w.writerow(["+".join(c["rules"]), c["corp"], c["name"], c["address"], c["patents"], c["process_patents"],
                            "" if c["product_share"] is None else f"{c['product_share']:.0%}", ";".join(c["caps"]), c["detail"]])
        print(f"\n===== {region.name}:候補 {len(cands)} 法人(既掲載を除く)")
        adopted = [c for c in cands if set(c["rules"]) & set(ADOPTED)]
        print(f"採用ルール(A・B・C)に該当:{len(adopted)} 法人、うち能力カテゴリが付く {sum(1 for c in adopted if 'B' in c['rules'])} 法人")
        print("ルールの組み合わせ:", dict(Counter("+".join(c["rules"]) for c in cands).most_common()))
        for k, label in RULES.items():
            rows = [c for c in cands if k in c["rules"]]
            print(f"\n-- ルール{k}{'' if k in ADOPTED else '【不採用・参考】'}({label}):{len(rows)} 法人、うちこのルールだけ {sum(1 for c in rows if c['rules'] == [k])}")
            for c in sorted(rows, key=lambda c: c["corp"])[:10]:
                print(f"   {c['name']}|{c['address'][:22]}|{c['detail'][:150]}|能力 {','.join(c['caps']) if 'B' in c['rules'] else '—'}")


if __name__ == "__main__":
    main()
