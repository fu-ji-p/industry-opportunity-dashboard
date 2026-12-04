"""国税庁 法人番号公表サイトの全件データ(神奈川県、CSV・Unicode)を取得する。キー不要。"""
from __future__ import annotations

import re

import requests

from pipeline.common import RAW, USER_AGENT
from pipeline.fetch._http import extract_flat

PAGE = "https://www.houjin-bangou.nta.go.jp/download/zenken/"
DEST = RAW / "houjin"
TOKEN_NAME = "jp.go.nta.houjin_bangou.framework.web.common.CNSFWTokenProcessor.request.token"


def fetch(force: bool = False):
    DEST.mkdir(parents=True, exist_ok=True)
    existing = sorted(DEST.glob("14_kanagawa_all_*.csv"))
    if existing and not force:
        return existing[-1]
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    html = s.get(PAGE, timeout=60).text
    token = re.search(rf'name="{re.escape(TOKEN_NAME)}" value="([^"]+)"', html).group(1)
    # ページには Shift_JIS、Unicode、XML の順で都道府県別の番号が並ぶ。2番目(CSV・Unicode)の神奈川県を使う
    ids = re.findall(r"神奈川県</dt>.*?doDownload\((\d+)\)", html, re.S)
    if len(ids) < 2:
        raise RuntimeError("ダウンロードページの構成が変わった(神奈川県のファイル番号が見つからない)")
    r = s.post(PAGE + "index.html", data={TOKEN_NAME: token, "event": "download", "selDlFileNo": ids[1]}, timeout=600)
    r.raise_for_status()
    z = DEST / "14.zip"
    z.write_bytes(r.content)
    files = extract_flat(z, DEST)
    return next(p for p in files if p.suffix == ".csv")


if __name__ == "__main__":
    print(fetch())
