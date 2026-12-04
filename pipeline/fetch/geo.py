"""地理データの取得:位置参照情報(ジオコーディング用)、国土数値情報、町丁別の経済センサス。キー不要。"""
from __future__ import annotations

from pipeline.common import RAW, Region, load_regions
from pipeline.fetch._http import download, extract_flat

# {pref} は都道府県コード2桁
ISJ = {
    "gaiku": "https://nlftp.mlit.go.jp/isj/dls/data/22.0a/{pref}000-22.0a.zip",   # 街区レベル(2023年版)
    "oaza": "https://nlftp.mlit.go.jp/isj/dls/data/17.0b/{pref}000-17.0b.zip",    # 大字・町丁目レベル
}
A29 = "https://nlftp.mlit.go.jp/ksj/gml/data/A29/A29-19/A29-19_{pref}_GML.zip"    # 用途地域(2019年度)
L05 = "https://nlftp.mlit.go.jp/ksj/gml/data/L05/L05-09/L05-1-09_14_GML.zip"      # 工業用地(2009年度、神奈川県)。公開版には使わない
CENSUS_TOWN = "https://www.e-stat.go.jp/gis/statmap-search/data?statsId=T001167&code={code}&downloadType=2"


def isj_dir(pref: str, kind: str):
    return RAW / "isj" / pref / kind


def fetch_isj(region: Region, force: bool = False):
    out = {}
    for k, url in ISJ.items():
        z = download(url.format(pref=region.pref_code), RAW / "isj" / region.pref_code / f"{k}.zip", force)
        d = isj_dir(region.pref_code, k)
        if not any(d.glob("*.csv")) or force:
            extract_flat(z, d, encoding="cp932")
        out[k] = next(d.glob("*.csv"))
    return out


def fetch_ksj(region: Region, force: bool = False):
    z = download(A29.format(pref=region.pref_code), RAW / "ksj" / f"A29_{region.pref_code}.zip", force)
    d = RAW / "ksj" / "A29"
    if not (d / f"A29-19_{region.city_code}.shp").exists() or force:
        extract_flat(z, d, encoding="cp932")
    out = {"A29": d}
    if region.pref_code == "14":
        z = download(L05, RAW / "ksj" / "L05.zip", force)
        d = RAW / "ksj" / "L05"
        if not any(d.glob("*.shp")) or force:
            extract_flat(z, d, encoding="cp932")
        out["L05"] = d
    return out


def fetch_census_town(region: Region, force: bool = False):
    d = RAW / "estat_census_town"
    for code in region.wards:
        z = download(CENSUS_TOWN.format(code=code), d / f"{code}.zip", force)
        if not (d / f"tblT001167C{code}.txt").exists() or force:
            extract_flat(z, d)
    return d


if __name__ == "__main__":
    for r in load_regions():
        print(r.name, fetch_isj(r), fetch_ksj(r), fetch_census_town(r))
