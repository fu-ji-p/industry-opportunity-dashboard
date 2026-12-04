import { Panel, SampleBadge } from "../components/ui";
import { num, pct } from "../lib/format";
import { useStore } from "../lib/store";

const LAYER_LABEL: Record<string, string> = {
  establishments: "事業所", town_stats: "町丁別の製造業統計", zones: "用途地域・工業用地・土地利用転換", specialization: "特化係数(産業別従業者数)",
  workforce: "人材(区別の製造業従業者数)", towns: "町丁の境界", facilities: "拠点・インフラ", transactions: "企業間の取引関係",
};

export function AboutPage() {
  const { data } = useStore();
  const d = data!;
  const cov = d.reference.coverage;
  const loc = d.region.local_label;
  const names = d.regions.map((r) => r.name).join("・");
  const count = new Map<string, number>();
  const tables: any[][] = [...Object.values(d.supply), d.zones.features.map((f) => f.properties), d.pilots.pilots, d.pilots.challenges,
    ...Object.values(d.themes).flatMap((t) => [t.actors, t.products, t.demand_plans, t.components, t.bom, t.process_requirements, t.captive_shares, t.sourcing_tiers])];
  for (const t of tables) for (const r of t) count.set(r.source_id, (count.get(r.source_id) ?? 0) + 1);
  count.set("estat_boundary_2020", d.towns.features.length);
  return (
    <div className="page stack about">
      <Panel title="このダッシュボードについて">
        <p>対象地域({names})の製造業の供給能力と、利用者が置いた需要シナリオを突き合わせる計算機です。<b>需要の予測値は出しません。</b>実データに置き換わった範囲と、合成データ(サンプル値)のままの範囲は下の表のとおりです。</p>
        <p data-testid="about-region">このページは、画面上部のタブで選んでいる <b>{d.region.name}</b> の状況を表示しています。需要テーマと実証フィールドは対象地域に共通で、供給側(事業所、統計、用途地域、拠点)だけが切り替わります。地域をまたいだ合算はしていません。</p>
        <p className="note">最終ビルド:{d.reference.built_at.replace("T", " ")}</p>
      </Panel>
      <Panel title={`カバー率(${d.region.name})`} testId="coverage-panel">
        <p>
          掲載している{loc}事業所 <b>{num(cov.listed_establishments)}</b> 件/経済センサスの{loc}製造業事業所数 <b>{num(cov.census_manufacturing_establishments)}</b> 件
          → カバー率 <b data-testid="coverage-rate">{pct(cov.rate, 1)}</b>{d.reference.layers.establishments?.status === "サンプル" && <SampleBadge />}
        </p>
        <p className="note">{cov.note}</p>
      </Panel>
      <Panel title={`レイヤーごとの状況(${d.region.name})`}>
        <table className="t" data-testid="layer-table">
          <thead><tr><th>レイヤー</th><th>状況</th><th>出典</th><th>備考</th></tr></thead>
          <tbody>
            {Object.entries(d.reference.layers).map(([k, v]) => (
              <tr key={k}><th>{LAYER_LABEL[k] ?? k}</th><td><span className={`status ls-${v.status}`}>{v.status}</span>{v.status === "サンプル" && <SampleBadge />}</td><td>{v.source_id ? d.sources.get(v.source_id)?.title ?? v.source_id : "—"}</td><td>{v.note ?? ""}</td></tr>
            ))}
          </tbody>
        </table>
      </Panel>
      <Panel title="データセット一覧" testId="sources-panel">
        <div className="scroll">
          <table className="t" data-testid="sources-table">
            <thead><tr><th>データ</th><th>提供元</th><th>状況</th><th>ライセンス・利用条件</th><th>取得日・更新日</th><th className="n">画面で使っている件数</th><th>カバー範囲・注意</th></tr></thead>
            <tbody>
              {d.reference.sources.map((s) => (
                <tr key={s.id}>
                  <th>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s.title}{s.is_synthetic && <SampleBadge />}</th>
                  <td>{s.publisher}</td><td><span className={`status ss-${s.status}`}>{s.status}</span></td><td>{s.license}</td><td>{s.retrieved_at ?? "—"}</td>
                  <td className="n">{num(count.get(s.id) ?? 0)}</td><td>{s.coverage_note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="計算と表示の約束ごと">
        <ul>
          <li>合成データには「サンプル値」のバッジを付けています。表では行見出しとパネル見出しにバッジを付け、各セルにはツールチップ(出典・取得日・サンプル値の別)を付けています。</li>
          <li>{loc}供給能力は従業者数からの概算です。「概算」と表示した数値は、カテゴリ間の相対比較として使ってください。</li>
          <li>道路距離と所要時間は、直線距離×1.3、平均時速25kmの概算です。</li>
          <li>産業分類から推定した能力は、地図で輪郭線のみのマーカーにしています。</li>
          <li>「出荷額・付加価値額」の画面は、経済構造実態調査(製造業事業所調査)の公表値をそのまま載せています。統計表で秘匿(X)とされた値は「秘匿」と表示し、逆算や按分はしていません。区市町村の単位では付加価値額が公表されていないため、粗付加価値額を別の項目として載せています。</li>
          <li>業種の届出が無い法人のうち、gBizINFOの認定・特許の情報から製造業と推定したものは、根拠を「公開データからの推定」とし、地図では破線の輪郭に中心の点を打ったマーカー、一覧と詳細では「推定」のバッジで区別しています。開発だけの会社や、工場が{loc}に無い会社が混じります。地図のフィルタで表示を外せます。</li>
        </ul>
      </Panel>
    </div>
  );
}
