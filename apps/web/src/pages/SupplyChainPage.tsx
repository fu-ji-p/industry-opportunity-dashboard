import type { TreeNode } from "@kid/engine";
import { useMemo, useState } from "react";
import { Chart, Panel, SampleBadge, Td } from "../components/ui";
import { downloadCsv, hours, num, yen } from "../lib/format";
import { useStore } from "../lib/store";
import { buildSankey, buildTree, useEngine } from "../lib/useEngine";

const KIND: Record<TreeNode["kind"], string> = { product: "製品", subsystem: "サブシステム", component: "部品", process: "工程" };

export function SupplyChainPage() {
  const s = useStore();
  const e = useEngine();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const tree = useMemo(() => (e ? buildTree(e.result, e.theme, { capability: e.capName }) : []), [e]);
  const sankey = useMemo(() => (e ? buildSankey(e.result, e.theme, e.yearIndex, s.mode === "value" ? "value" : "hours", { capability: e.capName, local: e.data.region.local_label }) : null), [e, s.mode]);
  const option = useMemo(() => {
    if (!sankey || !e) return {};
    const fmt = (v: number) => (s.mode === "value" ? yen(v) : hours(v)) + (e.prov.synthetic ? "(サンプル値)" : "");
    const colors = ["#0072B2", "#56B4E9", "#009E73", "#E69F00", "#D55E00"];
    return {
      tooltip: { trigger: "item" as const, formatter: (p: any) => (p.dataType === "edge" ? `${p.data.source} → ${p.data.target}<br/>${fmt(p.data.value)}` : `${p.name}<br/>${fmt(p.value)}`) },
      series: [{
        type: "sankey" as const, left: 8, right: 130, top: 26, bottom: 8, nodeWidth: 14, nodeGap: 9, nodeAlign: "justify" as const, draggable: false,
        emphasis: { focus: "adjacency" as const }, lineStyle: { color: "gradient" as const, opacity: 0.3 }, label: { fontSize: 11.5, color: "#1c2733", textBorderColor: "#fff", textBorderWidth: 3 },
        data: sankey.nodes.map((n) => ({ name: n.name, depth: n.layer, itemStyle: { color: colors[n.layer] } })),
        links: sankey.links,
      }],
    };
  }, [sankey, e, s.mode]);
  if (!e) return null;
  const { result: r, theme } = e;
  const i = e.yearIndex;
  const years = r.years;
  const isValue = s.mode === "value";
  const cell = (n: TreeNode, k: number) => (isValue ? yen(n.value[k]) : `${num(n.qty[k], 1)}`);
  const toggle = (id: string) => { const n = new Set(open); n.has(id) ? n.delete(id) : n.add(id); setOpen(n); };
  const rows: { n: TreeNode; depth: number }[] = [];
  const walk = (n: TreeNode, depth: number) => { rows.push({ n, depth }); if (open.has(n.id)) n.children.forEach((c) => walk(c, depth + 1)); };
  tree.forEach((n) => walk(n, 0));
  const allIds = () => { const ids: string[] = []; const w = (n: TreeNode) => { if (n.children.length) { ids.push(n.id); n.children.forEach(w); } }; tree.forEach(w); return ids; };
  const exportCsv = () => downloadCsv(`部品別必要量_${theme.theme.id}_${e.scenario.name}_${years[i]}.csv`, [
    ["年", "部品群", "部品", "必要数量", "単価(円)", "金額(円)", "うち獲得可能(円)", "必要工程時間(時間)", "確度", "サンプル値"],
    ...r.leaves.map((l) => [years[i], l.group_name, l.name, +l.qty[i].toFixed(3), Math.round(l.price[i]), Math.round(l.value[i]), Math.round(l.addressableValue[i]), +l.hours[i].toFixed(1), l.confidence, l.is_synthetic ? "はい" : "いいえ"]),
  ]);
  const yearSel = (
    <label className="inline">表示年
      <select value={s.year} onChange={(ev) => s.set({ year: Number(ev.target.value) })} data-testid="year-select">{years.map((y) => <option key={y}>{y}</option>)}</select>
    </label>
  );

  return (
    <div className="page stack">
      <Panel title={`サンキー図(${years[i]}年、${isValue ? "金額" : "必要工程時間"})`} prov={e.prov} testId="sankey-panel" actions={yearSel}>
        <div className="sankeyhead"><span>需要家</span><span>製品</span><span>部品群</span><span>能力カテゴリ</span><span>供給地域</span></div>
        {sankey && sankey.links.length ? <Chart option={option} height={460} testId="sankey" /> : <p className="note">{years[i]}年は需要がありません。</p>}
        <p className="note">{e.data.region.local_label}分は「獲得可能な需要 × {e.data.region.local_label}の充足率」。残りは部品ごとの調達先比率で周辺圏・国内・海外に按分。数量表示では部品の単位が混ざるため、必要工程時間で表しています。</p>
      </Panel>
      <Panel title={`階層ツリー(${isValue ? "金額" : "数量"})`} prov={e.prov} testId="tree-panel"
        actions={<><button type="button" className="link" onClick={() => setOpen(new Set(allIds()))} data-testid="tree-expand">すべて開く</button><button type="button" className="link" onClick={() => setOpen(new Set())}>閉じる</button></>}>
        <div className="scroll">
          <table className="t tree" data-testid="tree-table">
            <thead><tr><th>製品 → サブシステム → 部品 → 工程</th><th>単位</th>{years.map((y) => <th key={y} className={"n" + (y === years[i] ? " curyear" : "")}>{y}</th>)}</tr></thead>
            <tbody>
              {rows.map(({ n, depth }) => (
                <tr key={n.id} className={`k-${n.kind}`}>
                  <th style={{ paddingLeft: 8 + depth * 18 }}>
                    {n.children.length ? <button type="button" className="twisty" aria-expanded={open.has(n.id)} onClick={() => toggle(n.id)} data-testid={`tree-${n.id}`}>{open.has(n.id) ? "▾" : "▸"}</button> : <span className="twisty" />}
                    <span className="kind">{KIND[n.kind]}</span>{n.name}{e.prov.synthetic && depth === 0 && <SampleBadge />}
                  </th>
                  <td>{isValue ? "円" : n.unit}</td>
                  {years.map((y, k) => <Td key={y} prov={e.prov} className={y === years[i] ? "curyear" : ""}>{cell(n, k)}</Td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title={`部品別の必要量(${years[i]}年)`} prov={e.prov} testId="parts-panel" actions={<button type="button" onClick={exportCsv} data-testid="csv-export">CSVで書き出す</button>}>
        <div className="scroll">
          <table className="t" data-testid="parts-table">
            <thead><tr><th>部品群</th><th>部品</th><th className="n">必要数量</th><th className="n">単価</th><th className="n">金額</th><th className="n">必要工程時間</th></tr></thead>
            <tbody>
              {r.leaves.map((l) => (
                <tr key={l.component_id}>
                  <th>{l.group_name}</th><th>{l.name}{l.is_synthetic && <SampleBadge />}</th>
                  <Td prov={e.prov}>{num(l.qty[i], 1)}</Td><Td prov={e.prov}>{yen(l.price[i])}</Td><Td prov={e.prov}>{yen(l.value[i])}</Td><Td prov={e.prov}>{hours(l.hours[i])}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th colSpan={2}>合計</th><td /><td /><Td prov={e.prov}><span data-testid="parts-total-value">{yen(r.totals.value[i])}</span></Td><Td prov={e.prov}><span data-testid="parts-total-hours">{hours(r.totals.hours[i])}</span></Td></tr></tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
}
