"""gBizINFO の全件CSV(ZIP)から川崎市内の法人だけを抜き出し、data/raw/gbizinfo_dl/kawasaki_*.csv に保存する。"""
from __future__ import annotations

import csv
import io
import zipfile

from pipeline.common import RAW

DL = RAW / "gbizinfo_dl"


def subset_basic(force: bool = False):
    """基本情報:川崎市7区(市区町村コード131〜137)に登記のある法人。"""
    out = DL / "kawasaki_Kihonjoho.csv"
    src = DL / "Kihonjoho.zip"
    if out.exists() and not force:
        return out
    if not src.exists():
        return None
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f, out.open("w", encoding="utf-8", newline="") as o:
        r = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        w = csv.writer(o)
        head = next(r)
        w.writerow(head)
        i_pref, i_city = head.index("都道府県コード"), head.index("市区町村コード")
        for row in r:
            if row[i_pref] == "14" and row[i_city] in ("131", "132", "133", "134", "135", "136", "137"):
                w.writerow(row)
    return out


def subset_by_numbers(kind: str, numbers: set[str], force: bool = False):
    """基本情報以外:法人番号が numbers に入っている行だけを抜き出す。"""
    out = DL / f"kawasaki_{kind}.csv"
    src = DL / f"{kind}.zip"
    if out.exists() and not force:
        return out
    if not src.exists():
        return None
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f, out.open("w", encoding="utf-8", newline="") as o:
        r = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        w = csv.writer(o)
        w.writerow(next(r))
        for row in r:
            if row and row[0] in numbers:
                w.writerow(row)
    return out


def subset_sites_in_kawasaki(force: bool = False):
    """事業所情報(厚生年金の適用事業所):事業所の住所が川崎市内の行(法人の登記地は問わない)。"""
    out = DL / "kawasaki_sites_Jigyousyojoho.csv"
    src = DL / "Jigyousyojoho.zip"
    if out.exists() and not force:
        return out
    if not src.exists():
        return None
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f, out.open("w", encoding="utf-8", newline="") as o:
        r = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        w = csv.writer(o)
        head = next(r)
        w.writerow(head)
        i = head.index("事業所住所")
        for row in r:
            if len(row) > i and "川崎市" in row[i] and "神奈川県" in row[i]:
                w.writerow(row)
    return out


def subset_basic_by_numbers(numbers: set[str], force: bool = False):
    """基本情報:川崎市内に事業所を持つ市外登記の法人。"""
    out = DL / "kawasaki_external_Kihonjoho.csv"
    src = DL / "Kihonjoho.zip"
    if out.exists() and not force:
        return out
    if not src.exists():
        return None
    csv.field_size_limit(1 << 30)
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f, out.open("w", encoding="utf-8", newline="") as o:
        r = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        w = csv.writer(o)
        w.writerow(next(r))
        for row in r:
            if row and row[0] in numbers:
                w.writerow(row)
    return out


def run_all() -> None:
    """全件ZIPから川崎市分を切り出す(初回のみ数分かかる。2回目以降はキャッシュ)。"""
    basic = subset_basic()
    if basic is None:
        return
    with basic.open(encoding="utf-8", newline="") as f:
        local = {r[0] for r in csv.reader(f)}
    sites = subset_sites_in_kawasaki()
    ext: set[str] = set()
    if sites:
        with sites.open(encoding="utf-8", newline="") as f:
            ext = {r[0] for r in csv.reader(f)} - local
        subset_basic_by_numbers(ext)
    for kind in ("TodokedeNinteijoho", "Hojokinjoho", "Tokkyojoho", "Chotatsujoho", "Hyoshojoho"):
        subset_by_numbers(kind, local | ext, force=bool(ext) and not (DL / ".ext_done").exists())
    (DL / ".ext_done").write_text("ok")


if __name__ == "__main__":
    run_all()
