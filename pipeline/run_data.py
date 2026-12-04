"""`make data` の本体。取得(手順1〜3、8、9の入力)→ 整形 → 出力 → 品質レポート。

対象地域(config/regions.yaml)を順に処理する。
取得に失敗したソースがあっても止めない。該当レイヤーは「データ未取得」になる。
取得済みのファイルは data/raw にあるものを使う(再取得は各 fetch の force=True)。
"""
from __future__ import annotations

import sys
import traceback


def _step(label: str, fn) -> None:
    try:
        fn()
        print(f"[ok] {label}", flush=True)
    except Exception as e:  # noqa: BLE001
        print(f"[未取得] {label}: {e}", flush=True)
        traceback.print_exc(limit=1, file=sys.stderr)


def main() -> None:
    from pipeline.common import load_regions
    from pipeline.fetch import estat_api, estat_boundaries, geo, gbizinfo_download, houjin, prtr
    from pipeline.transform import gbiz_subset

    # 全国共通のファイル
    for kind in ("Kihonjoho", "Jigyousyojoho", "Hojokinjoho", "Tokkyojoho", "Chotatsujoho", "Hyoshojoho", "TodokedeNinteijoho"):
        _step(f"gBizINFO {kind}", lambda k=kind: gbizinfo_download.download(k))
    _step("PRTR", prtr.fetch)

    for r in load_regions():
        _step(f"{r.name} 境界(e-Stat)", lambda r=r: estat_boundaries.fetch(r))
        _step(f"{r.name} 法人番号公表サイト 全件データ({r.pref_name})", lambda r=r: houjin.fetch(r))
        _step(f"{r.name} gBizINFO の切り出し", lambda r=r: gbiz_subset.run_all(r))
        _step(f"{r.name} 位置参照情報", lambda r=r: geo.fetch_isj(r))
        _step(f"{r.name} 国土数値情報", lambda r=r: geo.fetch_ksj(r))
        _step(f"{r.name} 経済センサス 町丁別", lambda r=r: geo.fetch_census_town(r))
        for sid in (estat_api.TABLE_ESTABLISHMENTS, estat_api.TABLE_EMPLOYEES):
            _step(f"{r.name} e-Stat API {sid}", lambda r=r, s=sid: estat_api.stats_data(s, estat_api.areas_of(r)))

    sys.argv = [sys.argv[0], "--supply", "real"]
    from pipeline.build import build
    build.main()


if __name__ == "__main__":
    main()
