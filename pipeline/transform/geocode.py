"""住所を位置参照情報(国土交通省)と照合して緯度経度を付ける(9章 手順6)。

一致レベル: 街区(街区符号・地番まで一致)/町丁(大字・町丁目まで)/区(区の代表点)。
外部サービスには問い合わせず、手元のCSVだけで照合する。
"""
from __future__ import annotations

import csv
import re
import unicodedata
from dataclasses import dataclass

from pipeline.common import RAW

KANJI = "〇一二三四五六七八九"
WARD_NAMES = ["川崎区", "幸区", "中原区", "高津区", "宮前区", "多摩区", "麻生区"]


def kanji_num(n: int) -> str:
    """1〜99 を漢数字にする(丁目の表記用)。"""
    if n < 10:
        return KANJI[n]
    tens, ones = divmod(n, 10)
    return ("" if tens == 1 else KANJI[tens]) + "十" + (KANJI[ones] if ones else "")


def _kanji_to_int(s: str) -> int | None:
    if not s or any(ch not in KANJI + "十" for ch in s):
        return None
    if "十" in s:
        a, b = s.split("十", 1)
        return (KANJI.index(a) if a else 1) * 10 + (KANJI.index(b) if b else 0)
    return KANJI.index(s) if len(s) == 1 else None


def normalize(addr: str) -> str:
    s = unicodedata.normalize("NFKC", addr or "")
    s = re.sub(r"[\s　]+", "", s)
    s = re.sub(r"[‐‑‒–—―ー－ｰ−]", "-", s)  # 数字の間のハイフン類。カタカナ長音は後で町名照合に使うため下で戻す
    s = s.replace("ヶ", "ケ").replace("ヵ", "ケ").replace("之", "ノ").replace("の", "ノ")
    return s


def _town_key(name: str) -> str:
    s = unicodedata.normalize("NFKC", name)
    s = re.sub(r"[‐‑‒–—―ー－ｰ−]", "-", s)
    return s.replace("ヶ", "ケ").replace("ヵ", "ケ").replace("之", "ノ").replace("の", "ノ")


@dataclass
class Hit:
    lat: float
    lon: float
    level: str  # 街区 / 町丁 / 区
    town: str


class Geocoder:
    def __init__(self) -> None:
        # ward -> base(丁目を除いた町名) -> {丁目番号 or 0: (町丁名, lat, lon)}
        self.towns: dict[str, dict[str, dict[int, tuple[str, float, float]]]] = {w: {} for w in WARD_NAMES}
        # (ward, 町丁名) -> {街区符号: (lat, lon)}
        self.blocks: dict[tuple[str, str], dict[str, tuple[float, float]]] = {}
        self.ward_center: dict[str, tuple[float, float]] = {}
        acc: dict[str, list[tuple[float, float]]] = {w: [] for w in WARD_NAMES}
        with next((RAW / "isj" / "oaza").glob("*.csv")).open(encoding="cp932", newline="") as f:
            for r in csv.DictReader(f):
                city = r["市区町村名"]
                if not city.startswith("川崎市"):
                    continue
                ward, name = city[3:], r["大字町丁目名"]
                lat, lon = float(r["緯度"]), float(r["経度"])
                m = re.match(r"^(.*?)([〇一二三四五六七八九十]+)丁目$", name)
                base, chome = (m.group(1), _kanji_to_int(m.group(2)) or 0) if m else (name, 0)
                self.towns[ward].setdefault(_town_key(base), {})[chome] = (name, lat, lon)
                acc[ward].append((lat, lon))
        for w, pts in acc.items():
            self.ward_center[w] = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        with next((RAW / "isj" / "gaiku").glob("*.csv")).open(encoding="cp932", newline="") as f:
            for r in csv.DictReader(f):
                city = r["市区町村名"]
                if not city.startswith("川崎市"):
                    continue
                key = (city[3:], r["大字・丁目名"])
                self.blocks.setdefault(key, {}).setdefault(unicodedata.normalize("NFKC", r["街区符号・地番"]), (float(r["緯度"]), float(r["経度"])))
        # 長い町名から先に照合する(「小杉町」と「小杉」など)
        self._bases = {w: sorted(t, key=len, reverse=True) for w, t in self.towns.items()}

    def geocode(self, ward: str, rest: str) -> Hit:
        """ward: 区名。rest: 区より後ろの住所。"""
        s = normalize(rest)
        for base in self._bases.get(ward, []):
            if not s.startswith(base):
                continue
            tail = s[len(base):]
            variants = self.towns[ward][base]
            chome = 0
            if any(k > 0 for k in variants):
                m = re.match(r"^(\d+|[〇一二三四五六七八九十]+)(丁目|-|$)", tail)
                if m:
                    n = int(m.group(1)) if m.group(1).isdigit() else (_kanji_to_int(m.group(1)) or 0)
                    if n in variants:
                        chome, tail = n, tail[m.end():]
            if chome not in variants:
                # 丁目が読めない・存在しない場合は、その町名のどれかの丁目を代表点にする(町丁レベル)
                name, lat, lon = variants[min(variants)]
                return Hit(lat, lon, "町丁", name if len(variants) == 1 else base)
            name, lat, lon = variants[chome]
            m = re.match(r"^(\d+)", tail.lstrip("-"))
            blocks = self.blocks.get((ward, name), {})
            if m and m.group(1) in blocks:
                b = blocks[m.group(1)]
                return Hit(b[0], b[1], "街区", name)
            return Hit(lat, lon, "町丁", name)
        c = self.ward_center[ward]
        return Hit(c[0], c[1], "区", "")


def split_ward(address: str) -> tuple[str | None, str]:
    """「神奈川県川崎市川崎区扇町5-1」→ ("川崎区", "扇町5-1")。川崎市外なら (None, 元の文字列)。"""
    s = normalize(address)
    m = re.search(r"川崎市(川崎区|幸区|中原区|高津区|宮前区|多摩区|麻生区)(.*)$", s)
    return (m.group(1), m.group(2)) if m else (None, s)
