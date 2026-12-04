import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Chart, Estimate, Panel, SampleBadge, Td } from "../components/ui";
import { hours, num, pct, yen } from "../lib/format";
import { EMPTY_MAP_FILTER, useStore } from "../lib/store";
import { useEngine } from "../lib/useEngine";

export function OpportunityPage() {
  const s = useStore();
  const e = useEngine();
  const nav = useNavigate();
  const option = useMemo(() => {
    if (!e) return {};
    const r = e.result;
    const isValue = s.mode === "value";
    // 数量表示では金額の代わりに必要工程時間を使う
    const captive = isValue ? r.totals.captiveValue : r.years.map((_, i) => r.flows.reduce((x, f) => x + f.qty[i] * f.captiveShare * (r.process.get(f.component_id) ?? []).reduce((h, p) => h + p.hours, 0), 0));
    const addr = isValue ? r.totals.addressableValue : r.years.map((_, i) => r.totals.hours[i] - captive[i]);
    const fmt = (v: number) => (isValue ? yen(v) : hours(v)) + (e.prov.synthetic ? "(サンプル値)" : "");
    return {
      tooltip: { trigger: "axis" as const, axisPointer: { type: "shadow" as const }, valueFormatter: (v: any) => fmt(v) },
      legend: { bottom: 0 },
      grid: { left: 64, right: 16, top: 16, bottom: 48 },
      xAxis: { type: "category" as const, data: r.years },
      yAxis: { type: "value" as const, axisLabel: { formatter: (v: number) => (isValue ? `${num(v / 1e8)}億` : num(v)) } },
      series: [
        { name: "特定顧客にひもづく需要(内製・系列)", type: "bar" as const, stack: "d", data: captive, itemStyle: { color: "#999999", decal: { symbol: "rect", dashArrayX: [1, 0], dashArrayY: [2, 3], rotation: Math.PI / 4, color: "rgba(0,0,0,0.35)" } } },
        { name: "獲得可能な需要", type: "bar" as const, stack: "d", data: addr, itemStyle: { color: "#0072B2" } },
      ],
      aria: { enabled: true, decal: { show: true } },
    };
  }, [e, s.mode]);
  if (!e) return null;
  const { result: r, scores, capName, theme, data } = e;
  const loc = data.region.local_label;
  const i = e.yearIndex;
  const years = r.years;
  const openOnMap = (capId: string) => { s.set({ mapFilter: { ...EMPTY_MAP_FILTER, caps: [capId] }, selectedEstablishment: null }); nav("/"); };
  const byCap = new Map(r.capabilities.map((c) => [c.capability_id, c]));
  const hints = scores.filter((x) => x.gapHoursPeak > 0).map((x) => {
    const c = byCap.get(x.capability_id)!;
    const peak = c.gapHours.indexOf(Math.max(...c.gapHours));
    const h = theme.facility_hints.find((f) => f.capability_id === x.capability_id);
    return { x, c, peak, h, units: h ? x.gapHoursPeak / h.hours_per_unit_year : null };
  });
  const yearSel = (
    <label className="inline">表示年
      <select value={s.year} onChange={(ev) => s.set({ year: Number(ev.target.value) })} data-testid="year-select">{years.map((y) => <option key={y}>{y}</option>)}</select>
    </label>
  );

  return (
    <div className="page stack">
      <div className="grid2">
        <Panel title={`需要の内訳(${s.mode === "value" ? "金額" : "必要工程時間"})`} prov={e.prov} testId="breakdown-panel">
          <Chart option={option} height={300} testId="breakdown-chart" />
          <p className="note">{years[i]}年:獲得可能 <b data-testid="addressable-value">{yen(r.totals.addressableValue[i])}</b>/内製・系列 {yen(r.totals.captiveValue[i])}</p>
        </Panel>
        <Panel title="機会ランキング" prov={e.prov} estimate testId="ranking-panel">
          <table className="t" data-testid="ranking-table">
            <thead><tr><th className="n">順位</th><th>能力カテゴリ</th><th className="n">機会スコア</th><th className="n" title="期間計の不足額">不足額</th><th className="n">需要の伸び</th><th className="n">{loc}事業所</th><th className="n">確度</th><th /></tr></thead>
            <tbody>
              {scores.map((x, k) => (
                <tr key={x.capability_id} data-cap={x.capability_id}>
                  <td className="n">{k + 1}</td>
                  <th>{capName(x.capability_id)}{e.prov.synthetic && <SampleBadge />}</th>
                  <Td prov={e.prov}><span className="scorebar" style={{ ["--w" as any]: `${x.score}%` }}><b data-testid={`score-${x.capability_id}`}>{num(x.score, 1)}</b></span></Td>
                  <Td prov={e.prov}>{yen(x.gapValueTotal)}</Td>
                  <Td prov={e.prov}>{pct(x.growthRate)}/年</Td>
                  <Td prov={e.prov}>{num(x.establishments)}</Td>
                  <Td prov={e.prov}>{num(x.parts.confidence, 2)}</Td>
                  <td><button type="button" className="link" onClick={() => openOnMap(x.capability_id)} data-testid={`open-map-${x.capability_id}`}>地図で開く</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">機会スコア = 不足額 {data.reference.scoring.weights.gap_value}+需要の伸び {data.reference.scoring.weights.growth}+既存集積 {data.reference.scoring.weights.cluster}+前提の確度 {data.reference.scoring.weights.confidence}(config/scoring.yaml)。確度は 公表計画=1、報道=0.7、推定=0.4、サンプル値=0。</p>
        </Panel>
      </div>
      <Panel title={`能力ギャップ表(${years[i]}年)`} prov={e.prov} estimate testId="gap-panel" actions={yearSel}>
        <div className="scroll">
          <table className="t" data-testid="gap-table">
            <thead><tr><th>能力カテゴリ</th><th className="n">必要量</th><th className="n">{loc}供給能力</th><th className="n">充足率</th><th className="n">不足時間</th><th className="n">不足額</th><th className="n">対応可能な{loc}事業所</th></tr></thead>
            <tbody>
              {r.capabilities.map((c) => (
                <tr key={c.capability_id} data-cap={c.capability_id}>
                  <th>{capName(c.capability_id)}{e.prov.synthetic && <SampleBadge />}</th>
                  <Td prov={e.prov}><span data-testid={`need-${c.capability_id}`}>{hours(c.requiredHours[i])}</span></Td>
                  <Td prov={e.prov}>{hours(c.supplyHours)}</Td>
                  <Td prov={e.prov}><span className="fbar" style={{ ["--w" as any]: `${c.fulfillment[i] * 100}%` }}>{pct(c.fulfillment[i])}</span></Td>
                  <Td prov={e.prov}>{hours(c.gapHours[i])}</Td>
                  <Td prov={e.prov}><span data-testid={`gap-${c.capability_id}`}>{yen(c.gapValue[i])}</span></Td>
                  <Td prov={e.prov}>{num(c.establishments)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note">{loc}供給能力は「従業者数 × 年間工程時間 g × 新規需要に向けられる割合 u」による<Estimate />です(g={s.g ?? "能力ごとの既定値"}、u={s.u})。充足率の絶対値ではなく、カテゴリ間の相対比較として見てください。値は上の「計算設定」で変えられます。{s.wards.length > 0 && `地域フィルタ(${s.wards.join("、")})の事業所だけを${loc}供給能力に数えています。`}</p>
      </Panel>
      <Panel title="施設設計への示唆" prov={e.prov} estimate testId="hints-panel">
        {hints.length ? (
          <table className="t" data-testid="hints-table">
            <thead><tr><th>不足が大きい能力</th><th>必要な設備種別</th><th className="n">不足のピーク</th><th className="n">概算規模</th></tr></thead>
            <tbody>
              {hints.map(({ x, peak, h, units }) => (
                <tr key={x.capability_id}>
                  <th>{capName(x.capability_id)}{e.prov.synthetic && <SampleBadge />}</th>
                  <td>{h?.equipment_type ?? "(テーマ定義に設備種別が未登録)"}</td>
                  <Td prov={e.prov}>{hours(x.gapHoursPeak)}({years[peak]}年)</Td>
                  <Td prov={e.prov}>{units == null ? "—" : `約${num(Math.ceil(units))}台(1台 年${num(h!.hours_per_unit_year)}時間で換算)`}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="note">このシナリオでは不足する能力はありません。</p>}
      </Panel>
    </div>
  );
}
