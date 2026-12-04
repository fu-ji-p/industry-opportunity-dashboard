"""町丁境界を読み、簡素化して GeoJSON 用の GeoDataFrame にする。"""
from __future__ import annotations

import geopandas as gpd
import pandas as pd

from pipeline.common import RAW, Region


def load_towns(region: Region, simplify_m: float = 8.0) -> gpd.GeoDataFrame:
    frames = []
    for code, ward in region.wards.items():
        shp = RAW / "estat_boundary" / f"r2ka{code}.shp"
        if not shp.exists():
            raise FileNotFoundError(f"境界データが無い: {shp}(pipeline.fetch.estat_boundaries を先に実行)")
        g = gpd.read_file(shp, encoding="cp932")
        g["ward"] = ward
        frames.append(g)
    g = pd.concat(frames, ignore_index=True)
    g = g[g["HCODE"] == 8101]  # 8101 = 町丁・字等。水面(8154)を除く
    # 同じ町丁が複数ポリゴンに分かれている場合はまとめる
    g["area_code"] = g["KEY_CODE"].astype(str)
    g = g.dissolve(by="area_code", aggfunc={"S_NAME": "first", "ward": "first"}).reset_index()
    g = g.rename(columns={"S_NAME": "name"})
    g["name"] = g["name"].fillna("(名称なし)")
    if simplify_m:
        proj = g.to_crs(6677)  # 平面直角座標系 IX系(m)
        proj["geometry"] = proj.geometry.simplify(simplify_m, preserve_topology=True)
        g = proj.to_crs(4326)
    else:
        g = g.to_crs(4326)
    return g[["area_code", "name", "ward", "geometry"]]
