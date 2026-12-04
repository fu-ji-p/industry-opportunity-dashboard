"""取得スクリプト共通のダウンロード処理。"""
from __future__ import annotations

import time
import zipfile
from pathlib import Path

import requests

from pipeline.common import USER_AGENT


def download(url: str, dest: Path, force: bool = False, timeout: int = 600) -> Path:
    if dest.exists() and dest.stat().st_size > 0 and not force:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    with requests.get(url, headers={"User-Agent": USER_AGENT}, stream=True, timeout=timeout) as r:
        r.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".part")
        with tmp.open("wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)
        tmp.rename(dest)
    time.sleep(1)
    return dest


def extract_flat(zip_path: Path, dest: Path, encoding: str | None = None) -> list[Path]:
    """ZIP を dest 直下に展開する。中のパスは使わず、ファイル名だけを使う。"""
    dest.mkdir(parents=True, exist_ok=True)
    out = []
    with zipfile.ZipFile(zip_path, metadata_encoding=encoding) as zf:
        for info in zf.infolist():
            name = info.filename.replace("\\", "/").split("/")[-1]
            if not name or info.is_dir():
                continue
            p = dest / name
            p.write_bytes(zf.read(info))
            out.append(p)
    return out
