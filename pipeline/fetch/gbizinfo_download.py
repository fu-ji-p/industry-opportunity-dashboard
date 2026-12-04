"""gBizINFO のデータダウンロード機能(情報種別ごとの全件CSV)。

API を法人ごとに呼ぶと市内5万法人で十数時間かかるため、属性の一括取得にはこちらを使う。
トークンは API と共通(.env の GBIZINFO_API_TOKEN)。保存先は data/raw/gbizinfo_dl/(git管理外)。
"""
from __future__ import annotations

import sys
import time

import requests

from pipeline.common import RAW, USER_AGENT, load_env

TOP = "https://info.gbiz.go.jp/hojin/DownloadTop"
POST = "https://info.gbiz.go.jp/hojin/Download"
DEST = RAW / "gbizinfo_dl"
KINDS = {
    "Kihonjoho": "基本情報", "Jigyousyojoho": "事業所情報", "TodokedeNinteijoho": "届出・認定情報", "Hojokinjoho": "補助金情報",
    "Tokkyojoho": "特許情報", "Chotatsujoho": "調達情報", "Shokubajoho": "職場情報", "Hyoshojoho": "表彰情報",
}


def download(kind: str, force: bool = False) -> str:
    token = load_env().get("GBIZINFO_API_TOKEN")
    if not token:
        raise RuntimeError("GBIZINFO_API_TOKEN が .env に無い")
    DEST.mkdir(parents=True, exist_ok=True)
    out = DEST / f"{kind}.zip"
    if out.exists() and out.stat().st_size > 1000 and not force:
        return f"{kind}: キャッシュ済み {out.stat().st_size:,} bytes"
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    s.get(TOP, timeout=60)
    data = {"downfile": kind, "meta": "", "downenc": "UTF-8", "apiToken": token, "isZip": "on", "downtype": "zip"}
    with s.post(POST, data=data, stream=True, timeout=(60, 1800)) as r:
        ctype = r.headers.get("content-type", "")
        if r.status_code != 200 or "html" in ctype:
            return f"{kind}: 取得できず(HTTP {r.status_code}, {ctype})"
        tmp = out.with_suffix(".part")
        n = 0
        with tmp.open("wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
                n += len(chunk)
        tmp.rename(out)
    time.sleep(1)
    return f"{kind}: {n:,} bytes ({ctype})"


if __name__ == "__main__":
    for k in sys.argv[1:] or list(KINDS):
        print(download(k), flush=True)
