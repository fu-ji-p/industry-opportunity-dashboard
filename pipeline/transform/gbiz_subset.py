"""gBizINFO の全件CSV(ZIP)から対象地域の法人だけを抜き出し、data/raw/gbizinfo_dl/{地域id}_*.csv に保存する。"""
from __future__ import annotations

import csv
import io
import re
import zipfile

from pipeline.common import RAW, Region, load_regions

DL = RAW / "gbizinfo_dl"


def _filter(src_kind: str, out_name: str, keep, force: bool = False):
    """全件ZIPを1回読み、keep(見出し) が返す関数で行を選んで書き出す。"""
    out = DL / out_name
    src = DL / f"{src_kind}.zip"
    if out.exists() and not force:
        return out
    if not src.exists():
        return None
    csv.field_size_limit(1 << 30)
    tmp = out.with_suffix(".part")
    with zipfile.ZipFile(src) as z, z.open(z.namelist()[0]) as f, tmp.open("w", encoding="utf-8", newline="") as o:
        r = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))
        w = csv.writer(o)
        head = next(r)
        w.writerow(head)
        ok = keep(head)
        for row in r:
            if row and ok(row):
                w.writerow(row)
    tmp.rename(out)
    return out


def subset_basic(region: Region, force: bool = False):
    """基本情報:対象地域に登記のある法人(都道府県コードと市区町村コードで判定)。"""
    cities = {c[2:] for c in region.wards}

    def keep(head):
        i_pref, i_city = head.index("都道府県コード"), head.index("市区町村コード")
        return lambda row: row[i_pref] == region.pref_code and row[i_city] in cities
    return _filter("Kihonjoho", f"{region.id}_Kihonjoho.csv", keep, force)


def subset_by_numbers(region: Region, kind: str, numbers: set[str], force: bool = False):
    """基本情報以外:法人番号が numbers に入っている行だけを抜き出す。"""
    return _filter(kind, f"{region.id}_{kind}.csv", lambda head: lambda row: row[0] in numbers, force)


def subset_sites(region: Region, force: bool = False):
    """事業所情報(厚生年金の適用事業所):事業所の住所が対象地域内の行(法人の登記地は問わない)。"""
    prefix = region.pref_name + region.address_city

    def keep(head):
        i = head.index("事業所住所")

        def ok(row):
            if len(row) <= i:
                return False
            a = re.sub(r"[\s\u3000]+", "", row[i])
            return a.startswith(prefix) and region.split_address(a)[0] is not None
        return ok
    return _filter("Jigyousyojoho", f"{region.id}_sites_Jigyousyojoho.csv", keep, force)


def subset_basic_by_numbers(region: Region, numbers: set[str], force: bool = False):
    """基本情報:対象地域に事業所を持つ域外登記の法人。"""
    return _filter("Kihonjoho", f"{region.id}_external_Kihonjoho.csv", lambda head: lambda row: row[0] in numbers, force)


def run_all(region: Region) -> None:
    """全件ZIPから対象地域の分を切り出す(初回のみ数分かかる。2回目以降はキャッシュ)。"""
    basic = subset_basic(region)
    if basic is None:
        return
    with basic.open(encoding="utf-8", newline="") as f:
        local = {r[0] for r in csv.reader(f)}
    sites = subset_sites(region)
    ext: set[str] = set()
    if sites:
        with sites.open(encoding="utf-8", newline="") as f:
            ext = {r[0] for r in csv.reader(f)} - local
        subset_basic_by_numbers(region, ext)
    done = DL / f".ext_done_{region.id}"
    for kind in ("TodokedeNinteijoho", "Hojokinjoho", "Tokkyojoho", "Chotatsujoho", "Hyoshojoho"):
        subset_by_numbers(region, kind, local | ext, force=bool(ext) and not done.exists())
    done.write_text("ok")


if __name__ == "__main__":
    for r in load_regions():
        run_all(r)
