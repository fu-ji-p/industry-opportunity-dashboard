# 手入力CSVの書き方

PDFやWebページからの転記は人が行い、`data/manual/` のCSVに入力します。文字コードはUTF-8、1行目は見出しです。入力後に `make synthetic`(実データ投入後は `make data`)を実行すると画面に反映され、スキーマ検証で形式の誤りが分かります。

## 共通の4列

すべてのCSVの末尾に次の4列があります。

| 列 | 書き方 |
| --- | --- |
| `source_id` | `config/sources.yaml` に登録したID。新しい出典は先に台帳へ追加する |
| `retrieved_at` | 転記した日(`2026-12-04` の形) |
| `is_synthetic` | 実在の資料から転記した値は `false`。記入例・仮の値は `true` |
| `confidence` | `official`(公表計画)/`reported`(報道)/`estimated`(推定)/`sample`(サンプル値)。`is_synthetic` が `true` なら必ず `sample` |

**分からない値を推測で埋めないでください。** 空欄にできる列は空欄にし、どうしても仮の値を置くときは `is_synthetic=true` にします。

## facilities.csv(拠点・インフラ)

| 列 | 内容 |
| --- | --- |
| `region` | 対象地域のid(`kawasaki`、`ota`。`config/regions.yaml` のもの)。全地域に出す行は `*` |
| `id` | 重複しないID(例 `fac-ksp`) |
| `name` | 名称 |
| `category` | 研究開発/支援/港湾/IC/空港/貨物駅/教育/需要地 |
| `lat`, `lon` | 緯度・経度(10進)。地理院地図で場所を右クリックすると確認できる |
| `description` | 一言の説明 |

現在の行は位置が概略のため `is_synthetic=true` です。各拠点の公式情報で位置を確認したら `false` にし、`source_id` を実際の出典に変えてください。`category` が 需要地・港湾・空港・IC・貨物駅 の行は、事業所の詳細に出る距離・所要時間の行き先になります。

## pilots.csv(実証案件)

`id, theme_id, actor_id, actor_name, title, company, site, lat, lon, tech_area, start, end, status`

- `theme_id` は `config/themes/` のテーマID。`actor_id` はそのテーマの需要家ID(分からなければ空欄)。
- `start`、`end` は `2027-04` の形。未定なら空欄。
- `status` は 募集中/実施中/完了。
- `lat`、`lon` を空欄にすると地図にピンは出ません。

## challenges.csv(課題カード)

`id, theme_id, actor_name, site, challenge, wanted_tech, recruiting`

- `recruiting` は 募集中/準備中/終了。

## establishments.csv(事業所の名簿・調査)

公開データだけでは業種の分かる事業所が少ないため(カバー率は `docs/data-quality.md`)、名簿や独自調査の結果をここに入れます。
**転載の可否を名簿の提供元に確認してから入力してください。** 雛形は見出し行だけの状態で置いてあります。

| 列 | 書き方 |
| --- | --- |
| `name` | 法人名(必須)。空の行は読み飛ばす |
| `site_name` | 事業所名(「川崎工場」「京浜島工場」など)。無ければ空欄 |
| `corporate_number` | 法人番号13桁。分かれば必ず入れる(名寄せの第一キー)。不明なら空欄で、名称と住所で照合する |
| `address` | 「神奈川県川崎市川崎区…」「東京都大田区…」のように都道府県から書く。住所で対象地域を判定し、どの対象地域にも入らない住所は取り込まない |
| `jsic_code` | 日本標準産業分類(第13回改定)のコード。小分類3桁が望ましい。不明なら空欄 |
| `employees` | その事業所の従業者数。不明なら空欄(規模は「不明」と表示) |
| `capabilities` | 能力カテゴリのID(`config/capabilities.yaml`)を `;` 区切りで。例 `welding;sheet_metal` |
| `evidence` | `調査`/`名簿`/`自社Web` のいずれか。能力をどこで確かめたか |
| `equipment` | 主要設備(自由記述)。無ければ空欄 |
| `certifications` | 保有認証を `;` 区切りで。例 `ISO 9001;JIS Q 9100` |

`source_id` には `manual_establishments`(または台帳に足した名簿ごとのID)を書きます。
同じ法人番号・同じ町丁の事業所が公開データ側にもある場合は1件にまとめ、手入力の内容を優先します。

独自調査をするときの調査票の雛形は [survey-template.md](survey-template.md) にあります。
