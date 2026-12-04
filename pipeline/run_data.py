"""`make data` の本体。取得(手順1〜3、8、9の入力)→ 整形 → 出力 → 品質レポート。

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
    from pipeline.fetch import estat_api, estat_boundaries, geo, gbizinfo_download, houjin, prtr
    from pipeline.transform import gbiz_subset

    _step("境界(e-Stat)", estat_boundaries.fetch)
    _step("法人番号公表サイト 全件データ", houjin.fetch)
    for kind in ("Kihonjoho", "Jigyousyojoho", "Hojokinjoho", "Tokkyojoho", "Chotatsujoho", "Hyoshojoho", "TodokedeNinteijoho"):
        _step(f"gBizINFO {kind}", lambda k=kind: gbizinfo_download.download(k))
    _step("gBizINFO 川崎市分の切り出し", gbiz_subset.run_all)
    _step("PRTR", prtr.fetch)
    _step("位置参照情報", geo.fetch_isj)
    _step("国土数値情報", geo.fetch_ksj)
    _step("経済センサス 町丁別", geo.fetch_census_town)
    for sid in (estat_api.TABLE_ESTABLISHMENTS, estat_api.TABLE_EMPLOYEES):
        _step(f"e-Stat API {sid}", lambda s=sid: estat_api.stats_data(s, estat_api.KAWASAKI_AREAS))

    sys.argv = [sys.argv[0], "--supply", "real"]
    from pipeline.build import build
    build.main()


if __name__ == "__main__":
    main()
