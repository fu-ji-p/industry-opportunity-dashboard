"""国税庁 法人番号公表サイトの全件データ(都道府県別、CSV・Unicode)を取得する。キー不要。"""
from __future__ import annotations

import re
import time

import requests

from pipeline.common import RAW, USER_AGENT, Region, load_regions
from pipeline.fetch._http import extract_flat

PAGE = "https://www.houjin-bangou.nta.go.jp/download/zenken/"
DEST = RAW / "houjin"
TOKEN_NAME = "jp.go.nta.houjin_bangou.framework.web.common.CNSFWTokenProcessor.request.token"


def files(pref_code: str) -> list:
    """取得済みの全件CSV(例 14_kanagawa_all_20261130.csv)。東京都のように分割されている場合は全部。未取得なら空。"""
    if not (DEST / f"{pref_code}.complete").exists():
        return []
    fs = sorted(DEST.glob(f"{pref_code}_*_all_*.csv"))
    if not fs:
        return []
    date = max(re.search(r"_all_(\d{8})", f.name).group(1) for f in fs)
    return [f for f in fs if f"_all_{date}" in f.name]


def fetch(region: Region, force: bool = False) -> list:
    DEST.mkdir(parents=True, exist_ok=True)
    if files(region.pref_code) and not force:
        return files(region.pref_code)
    s = requests.Session()
    s.headers["User-Agent"] = USER_AGENT
    html = s.get(PAGE, timeout=60).text
    token = re.search(rf'name="{re.escape(TOKEN_NAME)}" value="([^"]+)"', html).group(1)
    # ページには Shift_JIS、Unicode、XML の順で都道府県別の一覧が並ぶ。2番目(CSV・Unicode)を使う。
    # 件数の多い都道府県は「分割1」「分割2」のように複数のファイルに分かれている
    blocks = re.findall(rf"{re.escape(region.pref_name)}</dt>\s*<dd>(.*?)</dd>", html, re.S)
    ids = re.findall(r"doDownload\((\d+)\)", blocks[1]) if len(blocks) >= 2 else []
    if not ids:
        raise RuntimeError(f"ダウンロードページの構成が変わった({region.pref_name}のファイル番号が見つからない)")
    for n, fid in enumerate(ids, 1):
        r = s.post(PAGE + "index.html", data={TOKEN_NAME: token, "event": "download", "selDlFileNo": fid}, timeout=1800)
        r.raise_for_status()
        z = DEST / f"{region.pref_code}_{n}.zip"
        z.write_bytes(r.content)
        extract_flat(z, DEST)
        time.sleep(1)
    (DEST / f"{region.pref_code}.complete").write_text(",".join(ids))
    return files(region.pref_code)


if __name__ == "__main__":
    for r in load_regions():
        print(r.name, fetch(r))
