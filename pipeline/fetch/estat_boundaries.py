"""e-Stat 統計GIS から町丁・字等の境界(2020年国勢調査、JGD2011)を区ごとに取得する。キー不要。"""
from __future__ import annotations

import time
import zipfile

import requests

from pipeline.common import RAW, USER_AGENT, Region, load_regions

URL = (
    "https://www.e-stat.go.jp/gis/statmap-search/data"
    "?dlserveyId=A002005212020&code={code}&coordSys=1&format=shape&downloadType=5&datum=2011"
)
DEST = RAW / "estat_boundary"


def fetch(region: Region, force: bool = False) -> list[str]:
    DEST.mkdir(parents=True, exist_ok=True)
    done = []
    for code in region.wards:
        shp = DEST / f"r2ka{code}.shp"
        if shp.exists() and not force:
            done.append(code)
            continue
        r = requests.get(URL.format(code=code), headers={"User-Agent": USER_AGENT}, timeout=120)
        r.raise_for_status()
        z = DEST / f"{code}.zip"
        z.write_bytes(r.content)
        with zipfile.ZipFile(z) as zf:
            for m in zf.namelist():
                # 展開先を固定し、パスを含む名前は使わない
                name = m.split("/")[-1]
                if name:
                    (DEST / name).write_bytes(zf.read(m))
        done.append(code)
        time.sleep(1)
    return done


if __name__ == "__main__":
    for r in load_regions():
        print(r.name, "取得した区:", fetch(r))
