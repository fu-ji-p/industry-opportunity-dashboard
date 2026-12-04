"""地理データの取得:位置参照情報(ジオコーディング用)、国土数値情報、町丁別の経済センサス。キー不要。"""
from __future__ import annotations

from pipeline.common import RAW, WARDS
from pipeline.fetch._http import download, extract_flat

ISJ = {
    "gaiku": "https://nlftp.mlit.go.jp/isj/dls/data/22.0a/14000-22.0a.zip",   # 街区レベル(2023年版)
    "oaza": "https://nlftp.mlit.go.jp/isj/dls/data/17.0b/14000-17.0b.zip",    # 大字・町丁目レベル
}
KSJ = {
    "A29": "https://nlftp.mlit.go.jp/ksj/gml/data/A29/A29-19/A29-19_14_GML.zip",   # 用途地域(2019年度、神奈川県)
    "L05": "https://nlftp.mlit.go.jp/ksj/gml/data/L05/L05-09/L05-1-09_14_GML.zip", # 工業用地(2009年度、神奈川県)
}
CENSUS_TOWN = "https://www.e-stat.go.jp/gis/statmap-search/data?statsId=T001167&code={code}&downloadType=2"


def fetch_isj(force: bool = False):
    out = {}
    for k, url in ISJ.items():
        z = download(url, RAW / "isj" / f"{k}.zip", force)
        d = RAW / "isj" / k
        if not any(d.glob("*.csv")) or force:
            extract_flat(z, d, encoding="cp932")
        out[k] = next(p for p in d.glob("*.csv") if "_" in p.name or True)
    return out


def fetch_ksj(force: bool = False):
    out = {}
    for k, url in KSJ.items():
        z = download(url, RAW / "ksj" / f"{k}.zip", force)
        d = RAW / "ksj" / k
        if not any(d.glob("*.shp")) or force:
            extract_flat(z, d, encoding="cp932")
        out[k] = d
    return out


def fetch_census_town(force: bool = False):
    d = RAW / "estat_census_town"
    for code in WARDS:
        z = download(CENSUS_TOWN.format(code=code), d / f"{code}.zip", force)
        if not (d / f"tblT001167C{code}.txt").exists() or force:
            extract_flat(z, d)
    return d


if __name__ == "__main__":
    print(fetch_isj())
    print(fetch_ksj())
    print(fetch_census_town())
