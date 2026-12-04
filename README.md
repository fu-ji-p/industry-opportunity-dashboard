# 川崎市 産業機会ダッシュボード

川崎市の製造業の供給能力を地図で示し、需要シナリオを動かすと「何を・どれだけ・どこで作る必要があり、市内で何が足りないか」を数量と金額で出す静的Webダッシュボードです。仕様は [SPEC.md](SPEC.md)。

**現在の状態(2026-12-04)**:フェーズ0〜5の受け入れ基準を満たしています。供給側(事業所、統計、用途地域)は実データ、需要側(数量、部品構成、単価、工程時間、内製比率)はサンプル値が中心です。公開データで業種が分かる事業所しか載せていないため、市内製造業事業所に対するカバー率は約9%です([docs/data-quality.md](docs/data-quality.md))。詳細は [docs/phase-status.md](docs/phase-status.md)。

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
  public/data/       パイプラインの成果物(JSON、GeoJSON)
  e2e/               Playwright のテスト
packages/schema/     Zod スキーマ(6章の全エンティティ)。パイプライン出力と画面入力を同じ定義で検証
packages/engine/     計算エンジン(7章)と単体テスト
pipeline/            Python パイプライン(fetch → transform → build)
data/raw/            取得した原データ(git管理外)
data/manual/         手入力CSV
data/synthetic/      合成データ
config/              capabilities.yaml、scoring.yaml、sources.yaml、themes/*.yaml
data/processed/      名寄せの判断ログ
docs/                data-availability.md、data-quality.md、assumptions-to-review.md、decisions.md、phase-status.md、manual-input.md、survey-template.md
```

## データの更新

```bash
make data
```

1コマンドで次を順に行います(SPEC 9章の手順1〜11)。取得済みのファイルは `data/raw/` のものを使うので、2回目以降は1分ほどで終わります。初回は gBizINFO の全件CSV(合計約650MB)を取得するため10分前後かかります。

| 手順 | 内容 | 入力 |
| --- | --- | --- |
| 1 | 川崎市7区の現存法人を抽出 | 法人番号公表サイト 全件データ(神奈川県) |
| 2 | 業種、従業員数、事業所、補助金、特許、調達、表彰、認定を法人番号で結合 | gBizINFO 全件CSV(`GBIZINFO_API_TOKEN`) |
| 3 | 製造拠点の補完 | PRTR個別事業所データ、`data/manual/establishments.csv` |
| 4〜5 | 名寄せ、製造業の絞り込み(業種不明は除外) | 判断は `data/processed/dedupe_log.csv` |
| 6 | ジオコーディング(手元で照合) | 位置参照情報 |
| 7 | 能力カテゴリの付与(根拠つき) | `config/capabilities.yaml` |
| 8 | 地域統計 | e-Stat API(`ESTAT_APP_ID`)、経済センサス町丁別 |
| 9 | 用途地域(工業系)。工業用地データは再配布不可のため公開版に載せない | 国土数値情報 |
| 10 | 需要テーマと手入力CSVの検証・出力 | `config/themes/*.yaml`、`data/manual/*.csv` |
| 11 | 品質レポート | → `docs/data-quality.md`、`docs/assumptions-to-review.md` |

- 最新のデータを取り直すときは、`data/raw/` の該当フォルダを消してから `make data` を実行します。
- 取得に失敗したソースがあっても止まりません。該当レイヤーは画面で「データ未取得」になります。
- 出典の台帳は `config/sources.yaml`。ここに書いた内容が「データについて」ページに出ます。
- 合成データに戻すときは `make synthetic`(乱数の種を固定しているので結果は毎回同じ)。
- テストは `make synthetic` と `make data` のどちらの後でも通ります。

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
| `establishments.csv` | 事業所の名簿・調査結果(能力カテゴリ、設備、認証)。カバー率を上げる主な手段 |
| `facilities.csv` | 拠点・インフラ(研究開発、支援、港湾、IC、空港、貨物駅、教育、需要地) |
| `pilots.csv` | 実証案件 |
| `challenges.csv` | 需要家の課題カード |

どのCSVも末尾に `source_id`(台帳のID)、`retrieved_at`(転記日)、`is_synthetic`、`confidence` の4列があります。実在の資料から転記した値は `is_synthetic=false`、記入例や仮の値は `true`(このとき `confidence` は必ず `sample`)。**分からない値を推測で埋めないでください。** 列ごとの書き方は [docs/manual-input.md](docs/manual-input.md)、調査票の雛形は [docs/survey-template.md](docs/survey-template.md) にあります。

## バージョン管理

変更のたびに `package.json` の `version` を上げ、[CHANGELOG.md](CHANGELOG.md) に追記し、`vX.Y.Z` のタグを付けてプッシュします。上げ方の目安は CHANGELOG.md の冒頭にあります。

## 表示上の約束ごと

- 合成データには「サンプル値」のバッジが付きます。
- 市内供給能力は従業者数からの換算で、「概算」と表示します。`g`(1人あたり年間工程時間)と `u`(新規需要に向けられる割合)は画面右上の「計算設定」で変えられます。
- 本ツールは置いた前提を展開する計算機で、需要の予測値は出しません。
