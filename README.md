# 川崎市・大田区 産業機会ダッシュボード

対象地域(川崎市、東京都大田区)の製造業の供給能力を地図で示し、需要シナリオを動かすと「何を・どれだけ・どこで作る必要があり、地域内で何が足りないか」を数量と金額で出す静的Webダッシュボードです。対象地域は画面上部のタブで切り替えます。仕様は [SPEC.md](SPEC.md)(川崎市を対象に書かれたもので、大田区は v0.2.0 で追加)。

**現在の状態(2026-12-05)**:フェーズ0〜5の受け入れ基準を満たしています。供給側(事業所、統計、用途地域)は実データ、需要側(数量、部品構成、単価、工程時間、内製比率)はサンプル値が中心です。公開データで業種が分かる事業所と、認定・特許から製造業と推定できる事業所(画面で「推定」と表示)しか載せていないため、製造業事業所に対するカバー率は川崎市で約10%、大田区で約8%です([docs/data-quality.md](docs/data-quality.md))。詳細は [docs/phase-status.md](docs/phase-status.md)。

## セットアップ

必要なもの:Node.js 20以上、Python 3.12。

```bash
make setup        # Python仮想環境(~/.venvs/kawasaki-dashboard)と npm 依存関係
make data         # 実データの取得 → 整形 → 静的ファイル出力 → 品質レポート → スキーマ検証(.env のキーが必要)
make dev          # http://localhost:5173
```

APIキーが無い環境では、合成データだけで全画面を動かせます。

```bash
make synthetic    # 町丁境界の取得 → 合成データ生成 → 静的ファイル出力 → スキーマ検証
```

配布用の静的ファイル一式は `npm run build` で `apps/web/dist/` に出力されます。相対パスで作っているので、どの階層に置いても動きます。

### APIキー

`.env.example` を `.env` にコピーして値を入れます。`.env` は `.gitignore` 済みで、キーはPythonのパイプラインだけが読みます(フロントのビルド物には入りません)。

| 変数 | 用途 | 取得先 |
| --- | --- | --- |
| `ESTAT_APP_ID` | e-Stat API(経済センサスの市区町村×産業小分類など) | https://www.e-stat.go.jp/api/ |
| `GBIZINFO_API_TOKEN` | gBizINFO(業種・従業員数・補助金・特許) | https://content.info.gbiz.go.jp/api/index.html |
| `HOUJIN_BANGOU_APP_ID` | 法人番号Web-API(全件CSVで足りるため任意) | https://www.houjin-bangou.nta.go.jp/webapi/ |
| `EDINET_API_KEY` | EDINET(MVPでは未使用) | — |

## テスト

```bash
npm test                 # 計算エンジンの単体テスト(Vitest)
make test                # 上記 + パイプラインのテスト(pytest)
npm run validate:data    # 出力データのスキーマ検証(Zod)
npm run e2e              # 画面テスト(Playwright。初回は npx playwright install chromium)
```

## 構成

```text
apps/web/            フロントエンド(Vite + React + MapLibre + ECharts + Zustand)
  public/data/       パイプラインの成果物(JSON、GeoJSON)。供給側は地域ごとのフォルダ(kawasaki/、ota/)、テーマと実証は共通
  e2e/               Playwright のテスト
packages/schema/     Zod スキーマ(6章の全エンティティ)。パイプライン出力と画面入力を同じ定義で検証
packages/engine/     計算エンジン(7章)と単体テスト
pipeline/            Python パイプライン(fetch → transform → build)
data/raw/            取得した原データ(git管理外)
data/manual/         手入力CSV
data/synthetic/      合成データ
config/              regions.yaml(対象地域)、capabilities.yaml、scoring.yaml、sources.yaml、themes/*.yaml
data/processed/      名寄せの判断ログ(地域ごと)
docs/                data-availability.md、data-quality.md、assumptions-to-review.md、decisions.md、phase-status.md、manual-input.md、survey-template.md
```

## データの更新

```bash
make data
```

1コマンドで、対象地域(`config/regions.yaml`)ごとに次を順に行います(SPEC 9章の手順1〜11)。取得済みのファイルは `data/raw/` のものを使うので、2回目以降は1分ほどで終わります。初回は gBizINFO の全件CSV(合計約650MB)と法人番号の全件データ(神奈川県・東京都)を取得するため10分前後かかります。

| 手順 | 内容 | 入力 |
| --- | --- | --- |
| 1 | 対象地域の現存法人を抽出 | 法人番号公表サイト 全件データ(神奈川県、東京都) |
| 2 | 業種、従業員数、事業所、補助金、特許、調達、表彰、認定を法人番号で結合 | gBizINFO 全件CSV(`GBIZINFO_API_TOKEN`) |
| 3 | 製造拠点の補完 | PRTR個別事業所データ、`data/manual/establishments.csv` |
| 4〜5 | 名寄せ、製造業の絞り込み(業種不明は除外) | 判断は `data/processed/{地域id}/dedupe_log.csv` |
| 6 | ジオコーディング(手元で照合) | 位置参照情報 |
| 7 | 能力カテゴリの付与(根拠つき) | `config/capabilities.yaml` |
| 8 | 地域統計 | e-Stat API(`ESTAT_APP_ID`)、経済センサス町丁別 |
| 9 | 用途地域(工業系)。利用条件は市区町村ごとに違う(下の「データの利用条件」)。工業用地データは再配布不可のため載せない | 国土数値情報 |
| 10 | 需要テーマと手入力CSVの検証・出力 | `config/themes/*.yaml`、`data/manual/*.csv` |
| 11 | 品質レポート | → `docs/data-quality.md`、`docs/assumptions-to-review.md` |

- 最新のデータを取り直すときは、`data/raw/` の該当フォルダを消してから `make data` を実行します。
- 取得に失敗したソースがあっても止まりません。該当レイヤーは画面で「データ未取得」になります。
- 出典の台帳は `config/sources.yaml`。ここに書いた内容が「データについて」ページに出ます。
- 合成データに戻すときは `make synthetic`(乱数の種を固定しているので結果は毎回同じ)。
- テストは `make synthetic` と `make data` のどちらの後でも通ります。

## データの利用条件

`apps/web/public/data/` のデータは、出典ごとに利用条件が違います。一覧は画面の「データについて」と `config/sources.yaml` にあります。再利用するときは特に次の点に注意してください。

- **大田区の用途地域(`data/ota/zones.geojson`)は有償の用途に使えません。** 国土数値情報(用途地域、令和元年度)の市区町村別の利用条件で、大田区は「条件を付して公開可(有償利用不可)」です。川崎市分は「オープンデータ公開可」です。
- 国土数値情報を使うときは、出典「国土交通省国土数値情報ダウンロードサイト」を表示し、加工したことを明記します(本データは工業系の用途だけを抜き出し、形状を簡素化しています)。

## 対象地域の追加

対象地域は `config/regions.yaml` で定義しています。1件足して `make data` を実行すると、画面上部のタブに現れます。

- 必要な項目は、都道府県・市区町村コード、地域フィルタに出す区、住所の書き出し(市名)、地図の表示範囲です。書き方はファイル冒頭の説明を参照してください。
- 新しい区名を使うときは `packages/schema/src/index.ts` の `Ward` にも足します。
- 拠点・インフラは `data/manual/facilities.csv` の `region` 列で地域を分けます(`*` は全地域共通)。
- 国土数値情報の用途地域は、市区町村別の利用条件を確認してから `zones_redistributable` を `true` にしてください。`false` の地域は公開版に載りません。
- 需要テーマ(`config/themes/`)と実証フィールドは地域共通です。供給側(事業所、統計、用途地域、拠点)だけが地域ごとに切り替わり、地域をまたいだ合算はしません。
- 共有URLには対象地域が入ります。`?region=ota` のように最初に開く地域を指定することもできます。

## テーマの追加

`config/themes/` にYAMLを1つ足して `make data`(または `make synthetic`)を実行すると、画面上部のテーマ選択に現れます。コードの変更は要りません。2つ目のテーマ `config/themes/space.yaml`(宇宙機器)はこの方法で追加したものです。書き方は `config/themes/hydrogen.yaml` の冒頭の説明を参照してください。要点:

- `defaults` に出典情報(`source_id`、`retrieved_at`、`is_synthetic`、`confidence`)を書くと全レコードに付きます。公表資料に基づく行だけ、行の中で `confidence: official`、`is_synthetic: false`、`source_url: ...` と上書きします。
- 推測で値を埋めないでください。分からない値は `is_synthetic: true`、`confidence: sample` のままにします(画面に「サンプル値」と出ます)。
- `process_requirements` の能力カテゴリIDは `config/capabilities.yaml` のものを使います。
- サンプル値のまま残っている前提は、ビルドのたびに [docs/assumptions-to-review.md](docs/assumptions-to-review.md) に一覧が出ます。
- 新しい出典を使うときは、先に `config/sources.yaml` にIDを登録します。

## 手入力CSVの書き方

PDFやWebページからの転記は人が行い、`data/manual/` のCSV(UTF-8、1行目は見出し)に入力します。入力後に `make data` を実行すると画面に反映され、スキーマ検証で形式の誤りが分かります。

| ファイル | 内容 |
| --- | --- |
| `establishments.csv` | 事業所の名簿・調査結果(能力カテゴリ、設備、認証)。カバー率を上げる主な手段。住所で対象地域を判定する |
| `facilities.csv` | 拠点・インフラ(研究開発、支援、港湾、IC、空港、貨物駅、教育、需要地)。`region` 列で対象地域を分ける |
| `pilots.csv` | 実証案件 |
| `challenges.csv` | 需要家の課題カード |

どのCSVも末尾に `source_id`(台帳のID)、`retrieved_at`(転記日)、`is_synthetic`、`confidence` の4列があります。実在の資料から転記した値は `is_synthetic=false`、記入例や仮の値は `true`(このとき `confidence` は必ず `sample`)。**分からない値を推測で埋めないでください。** 列ごとの書き方は [docs/manual-input.md](docs/manual-input.md)、調査票の雛形は [docs/survey-template.md](docs/survey-template.md) にあります。

## バージョン管理

変更のたびに `package.json` の `version` を上げ、[CHANGELOG.md](CHANGELOG.md) に追記し、`vX.Y.Z` のタグを付けてプッシュします。上げ方の目安は CHANGELOG.md の冒頭にあります。

## 表示上の約束ごと

- 合成データには「サンプル値」のバッジが付きます。
- 地域内(市内・区内)の供給能力は従業者数からの換算で、「概算」と表示します。`g`(1人あたり年間工程時間)と `u`(新規需要に向けられる割合)は画面右上の「計算設定」で変えられます。
- 本ツールは置いた前提を展開する計算機で、需要の予測値は出しません。
