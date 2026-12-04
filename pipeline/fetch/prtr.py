"""PRTR 個別事業所データ(環境省・経済産業省)の最新年度を取得する。キー不要。"""
from __future__ import annotations

from pipeline.common import RAW
from pipeline.fetch._http import download, extract_flat

# 年度が増えたら先頭に足す。R06 = 2024年度排出分(2026年2月公表)
YEARS = ["R06"]
URL = "https://www.env.go.jp/chemi/prtr/kaiji/data/{y}PRTRdata.zip"
DEST = RAW / "prtr"


def fetch(force: bool = False):
    y = YEARS[0]
    z = download(URL.format(y=y), DEST / f"{y}.zip", force)
    out = DEST / y
    if not (out / "本紙.txt").exists() or force:
        extract_flat(z, out, encoding="cp932")
    return out


if __name__ == "__main__":
    print(fetch())
