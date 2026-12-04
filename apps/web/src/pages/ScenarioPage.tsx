import { CONFIDENCE_LABEL } from "@kid/schema";
import { useMemo, useState } from "react";
import { Chart, Panel, SampleBadge, Td, V } from "../components/ui";
import { num, provOf, yen } from "../lib/format";
import { useStore } from "../lib/store";
import { useEngine } from "../lib/useEngine";

export function ScenarioPage() {
  const s = useStore();
  const e = useEngine();
  const [copied, setCopied] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const option = useMemo(() => {
    if (!e) return {};
    const { result: r, baseResult: b } = e;
    const same = r === b;
    const syn = e.prov.synthetic ? "(サンプル値)" : "";
    return {
      tooltip: { trigger: "axis" as const, valueFormatter: (v: any) => (typeof v === "number" ? (v > 1e5 ? yen(v) : num(v, 1)) + syn : v) },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      grid: { left: 56, right: 56, top: 30, bottom: 56 },
      xAxis: { type: "category" as const, data: r.years },
      yAxis: [
        { type: "value" as const, name: `数量(${e.theme.theme.unit_label})`, nameTextStyle: { fontSize: 10 } },
        { type: "value" as const, name: "金額(億円)", nameTextStyle: { fontSize: 10 }, axisLabel: { formatter: (v: number) => num(v / 1e8) }, splitLine: { show: false } },
      ],
      series: [
        { name: "数量", type: "line" as const, symbol: "circle", data: r.totals.units, lineStyle: { width: 2.5 }, color: "#0072B2" },
        { name: "金額", type: "line" as const, symbol: "triangle", yAxisIndex: 1, data: r.totals.value, lineStyle: { width: 2.5 }, color: "#D55E00" },
        ...(same ? [] : [
          { name: "数量(基準)", type: "line" as const, symbol: "emptyCircle", data: b.totals.units, lineStyle: { type: "dashed" as const, width: 1.5 }, color: "#0072B2" },
          { name: "金額(基準)", type: "line" as const, symbol: "emptyTriangle", yAxisIndex: 1, data: b.totals.value, lineStyle: { type: "dashed" as const, width: 1.5 }, color: "#D55E00" },
        ]),
      ],
    };
  }, [e]);
  if (!e) return null;
  const { theme, scenario: sc, result: r, baseResult: b, data } = e;
  const list = s.scenarios[s.themeId];
  const i = e.yearIndex;
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const years = r.years;
  const base0 = data.themes[s.themeId];
  const rows = theme.actors.flatMap((a) => theme.products.filter((p) => base0.demand_plans.some((d) => d.actor_id === a.id && d.product_id === p.id) || Object.keys(sc.plan_overrides).some((k) => k.startsWith(`${a.id}|${p.id}|`))).map((p) => ({ a, p })));
  const planValue = (a: string, p: string, y: number) => sc.plan_overrides[`${a}|${p}|${y}`] ?? sum(base0.demand_plans.filter((d) => d.actor_id === a && d.product_id === p && d.year === y).map((d) => d.units));
  const setPlan = (a: string, p: string, y: number, v: number) => s.updateScenario((x) => ({ ...x, plan_overrides: { ...x.plan_overrides, [`${a}|${p}|${y}`]: Math.max(0, v) } }));
  const share = async () => {
    await new Promise((res) => setTimeout(res, 200)); // URL の書き換えを待つ
    try { await navigator.clipboard.writeText(window.location.href); } catch { /* クリップボードが使えない環境では下の入力欄から写す */ }
    setCopied(true);
  };
  const shown = showAll ? years : years.filter((y) => y <= years[0] + 9);

  return (
    <div className="page cols3">
      <aside className="side left">
        <Panel title="シナリオ" testId="scenario-list">
          <ul className="scenarios">
            {list.map((x) => (
              <li key={x.id} className={x.id === sc.id ? "cur" : ""}>
                <button type="button" className="link" onClick={() => s.set({ activeId: { ...s.activeId, [s.themeId]: x.id } })} data-testid={`scenario-${x.id}`}>{x.name}</button>
                {!x.builtin && <span className="muted">(追加)</span>}
              </li>
            ))}
          </ul>
          <label>名前<input value={sc.name} onChange={(ev) => s.renameScenario(ev.target.value)} data-testid="scenario-name" /></label>
          <div className="btns">
            <button type="button" onClick={s.duplicateScenario} data-testid="scenario-duplicate">複製</button>
            <button type="button" onClick={s.resetScenario} disabled={!base0.scenarios.some((o) => o.id === sc.id)}>既定に戻す</button>
            <button type="button" onClick={s.deleteScenario} disabled={sc.builtin}>削除</button>
          </div>
          <button type="button" onClick={share} data-testid="share-url">共有用URLをコピー</button>
          {copied && <p className="note" data-testid="share-done">現在の状態を含むURLです。<input readOnly value={window.location.href} onFocus={(ev) => ev.currentTarget.select()} data-testid="share-url-value" /></p>}
        </Panel>
        <Panel title="調整項目">
          <h3>需要家ごと</h3>
          {theme.actors.map((a) => {
            const m = sc.actor_multipliers[a.id] ?? 1, dd = sc.ramp_shift_years[a.id] ?? 0;
            const cap = sc.captive_overrides[a.id];
            return (
              <div className="adj" key={a.id}>
                <b>{a.name}</b>{a.is_synthetic && <SampleBadge />}
                <label>数量倍率 <output>{Math.round(m * 100)}%</output>
                  <input type="range" min={0} max={300} step={5} value={Math.round(m * 100)} data-testid={`mult-${a.id}`}
                    onChange={(ev) => s.updateScenario((x) => ({ ...x, actor_multipliers: { ...x.actor_multipliers, [a.id]: Number(ev.target.value) / 100 } }))} />
                </label>
                <label>立ち上がり年のずれ <output>{dd > 0 ? `+${dd}` : dd}年</output>
                  <input type="range" min={-3} max={5} step={1} value={dd} data-testid={`shift-${a.id}`}
                    onChange={(ev) => s.updateScenario((x) => ({ ...x, ramp_shift_years: { ...x.ramp_shift_years, [a.id]: Number(ev.target.value) } }))} />
                </label>
                <label>内製比率 <output>{cap == null ? "部品ごとの既定値" : `${Math.round(cap * 100)}%`}</output>
                  <input type="range" min={0} max={100} step={5} value={cap == null ? 0 : Math.round(cap * 100)} data-testid={`captive-${a.id}`}
                    onChange={(ev) => s.updateScenario((x) => ({ ...x, captive_overrides: { ...x.captive_overrides, [a.id]: Number(ev.target.value) / 100 } }))} />
                </label>
                {cap != null && <button type="button" className="link" onClick={() => s.updateScenario((x) => { const { [a.id]: _, ...rest } = x.captive_overrides; return { ...x, captive_overrides: rest }; })}>部品ごとの既定値に戻す</button>}
              </div>
            );
          })}
          <h3>製品ごと</h3>
          {theme.products.map((p) => {
            const L = p.id in sc.cycle_overrides ? sc.cycle_overrides[p.id] : p.replacement_cycle_years;
            return (
              <div className="adj" key={p.id}>
                <label><b>{p.name}</b> 更新サイクル(年、0は更新なし)
                  <input type="number" min={0} max={30} step={1} value={L ?? 0} data-testid={`cycle-${p.id}`}
                    onChange={(ev) => s.updateScenario((x) => ({ ...x, cycle_overrides: { ...x.cycle_overrides, [p.id]: Number(ev.target.value) > 0 ? Number(ev.target.value) : null } }))} />
                </label>
              </div>
            );
          })}
        </Panel>
      </aside>

      <div className="center">
        <Panel title="需要家×製品の年次数量(基準数量)" prov={e.prov} testId="plan-table"
          actions={<button type="button" className="link" onClick={() => setShowAll(!showAll)}>{showAll ? "前半だけ表示" : `${years[years.length - 1]}年まで表示`}</button>}>
          <p className="note">セルの数値は直接編集できます。倍率・年のずれ・更新サイクルは左の調整項目で動かし、結果は右のグラフと他の画面に反映されます。</p>
          <div className="scroll">
            <table className="t plan">
              <thead><tr><th>需要家</th><th>製品</th><th>出典・確度</th>{shown.map((y) => <th key={y} className="n">{y}</th>)}</tr></thead>
              <tbody>
                {rows.map(({ a, p }) => {
                  const plan = base0.demand_plans.find((d) => d.actor_id === a.id && d.product_id === p.id);
                  const pv = provOf(data.sources, plan ?? a);
                  return (
                    <tr key={a.id + p.id}>
                      <th>{a.name}</th><th>{p.name}<span className="muted">({p.unit})</span></th>
                      <td title={pv.text}>
                        {plan?.source_url ? <a href={plan.source_url} target="_blank" rel="noreferrer">{plan.source_note ?? "出典"}</a> : <span>{plan?.source_note ?? "—"}</span>}
                        <span className={"conf conf-" + (plan?.confidence ?? "sample")}>{CONFIDENCE_LABEL[plan?.confidence ?? "sample"]}</span>
                      </td>
                      {shown.map((y) => (
                        <td key={y} className={"n edit" + (`${a.id}|${p.id}|${y}` in sc.plan_overrides ? " edited" : "")} title={pv.text}>
                          <input type="number" min={0} step={1} value={planValue(a.id, p.id, y)} aria-label={`${a.name} ${p.name} ${y}年`} data-testid={`plan-${a.id}-${p.id}-${y}`}
                            onChange={(ev) => setPlan(a.id, p.id, y, Number(ev.target.value))} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="シナリオ適用後の総需要(更新需要を含む)" prov={e.prov}>
          <div className="scroll">
            <table className="t">
              <thead><tr><th>需要家</th><th>製品</th>{shown.map((y) => <th key={y} className="n">{y}</th>)}</tr></thead>
              <tbody>
                {r.demand.map((dm) => (
                  <tr key={dm.actor_id + dm.product_id}>
                    <th>{theme.actors.find((a) => a.id === dm.actor_id)?.name}</th><th>{theme.products.find((p) => p.id === dm.product_id)?.name}</th>
                    {shown.map((y) => <Td key={y} prov={e.prov}>{num(dm.units[years.indexOf(y)], 1)}</Td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <aside className="side right">
        <Panel title="年次の総需要" prov={e.prov} testId="demand-chart-panel">
          <Chart option={option} height={320} testId="demand-chart" />
          <table className="t small" data-testid="demand-summary">
            <thead><tr><th>{s.year}年</th><th className="n">このシナリオ</th><th className="n">基準との差</th></tr></thead>
            <tbody>
              <tr><th>数量</th><Td prov={e.prov}><span data-testid="total-units">{num(r.totals.units[i], 1)}</span></Td><Td prov={e.prov}>{num(r.totals.units[i] - b.totals.units[i], 1)}</Td></tr>
              <tr><th>金額</th><Td prov={e.prov}><span data-testid="total-value">{yen(r.totals.value[i])}</span></Td><Td prov={e.prov}>{yen(r.totals.value[i] - b.totals.value[i])}</Td></tr>
              <tr><th>期間計の金額</th><Td prov={e.prov}>{yen(sum(r.totals.value))}</Td><Td prov={e.prov}>{yen(sum(r.totals.value) - sum(b.totals.value))}</Td></tr>
            </tbody>
          </table>
          <label>表示年 <output>{s.year}</output>
            <input type="range" min={years[0]} max={years[years.length - 1]} value={s.year} onChange={(ev) => s.set({ year: Number(ev.target.value) })} data-testid="year-slider" />
          </label>
          <p className="note">予測ではなく、置いた前提を展開した値です。再計算 <V prov={{ text: "この端末での計算時間", synthetic: false }}>{e.elapsedMs.toFixed(1)}ミリ秒</V></p>
        </Panel>
        <Panel title="前提の出典と確度" prov={e.prov}>
          <table className="t small">
            <thead><tr><th>前提</th><th>確度</th><th className="n">件数</th></tr></thead>
            <tbody>
              {([["数量計画", theme.demand_plans], ["部品・単価", theme.components], ["部品構成", theme.bom], ["工程時間", theme.process_requirements], ["内製比率", theme.captive_shares], ["供給地域", theme.sourcing_tiers]] as const).flatMap(([label, rs]) => {
                const by = new Map<string, number>();
                for (const x of rs) by.set(x.confidence, (by.get(x.confidence) ?? 0) + 1);
                return [...by].map(([c, n]) => <tr key={label + c}><th>{label}</th><td><span className={"conf conf-" + c}>{CONFIDENCE_LABEL[c as keyof typeof CONFIDENCE_LABEL]}</span></td><td className="n">{n}</td></tr>);
              })}
            </tbody>
          </table>
        </Panel>
      </aside>
    </div>
  );
}
