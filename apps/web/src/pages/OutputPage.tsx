import { locationQuotient } from "@kid/engine";
import { JSIC_MFG_NAMES, MFG_OUTPUT_SOURCE, type AreaStat } from "@kid/schema";
import { useMemo, useState } from "react";
import { Chart, NoData, Panel, Td } from "../components/ui";
import { downloadCsv, num, provOf, yen } from "../lib/format";
import { useStore } from "../lib/store";

type Field = "establishments" | "employees" | "shipments_jpy" | "value_added_jpy" | "gross_value_added_jpy";
const isSuppressed = (r: AreaStat | undefined, f: Field) => !!r?.suppressed?.includes(f);
/** CSV 用。秘匿は「X」(統計表の表記のまま)、公表なしは空欄 */
const csvValue = (r: AreaStat, f: Field) => (isSuppressed(r, f) ? "X" : r[f] ?? null);

/** 産業中分類別の製造品出荷額等・付加価値額(経済構造実態調査 製造業事業所調査) */
export function OutputPage() {
  const { data } = useStore();
  const d = data!;
  const rows = useMemo(() => d.supply.area_stats.filter((s) => s.source_id === MFG_OUTPUT_SOURCE), [d]);
  const areas = useMemo(() => {
    const seen = new Map<string, { code: string; name: string; level: string }>();
    for (const r of rows) if (r.area_level !== "全国" && !seen.has(r.area_code)) seen.set(r.area_code, { code: r.area_code, name: r.area_name, level: r.area_level });
    // 対象地域全体を先頭に、区はコード順
    return [...seen.values()].sort((a, b) => (a.level === "市" ? -1 : b.level === "市" ? 1 : a.code.localeCompare(b.code)));
  }, [rows]);
  const [picked, setPicked] = useState<string | null>(null);
  const area = areas.find((a) => a.code === picked) ?? areas[0];

  const view = useMemo(() => {
    if (!area) return null;
    const mine = rows.filter((r) => r.area_code === area.code);
    const nat = new Map(rows.filter((r) => r.area_level === "全国").map((r) => [r.jsic_code, r]));
    const total = mine.find((r) => r.jsic_code === "E");
    const items = mine.filter((r) => r.jsic_code !== "E").sort((a, b) => a.jsic_code.localeCompare(b.jsic_code));
    // 中分類別に公表されているのが付加価値額か粗付加価値額かは、地域の単位で決まる(混ぜない)
    const hasVa = items.some((r) => r.value_added_jpy != null || isSuppressed(r, "value_added_jpy"));
    const vaField: Field = hasVa ? "value_added_jpy" : "gross_value_added_jpy";
    const list = items.map((r) => ({
      r,
      name: JSIC_MFG_NAMES[r.jsic_code] ?? r.jsic_code,
      share: r.shipments_jpy != null && total?.shipments_jpy ? r.shipments_jpy / total.shipments_jpy : null,
      lq: locationQuotient(r.shipments_jpy, total?.shipments_jpy ?? null, nat.get(r.jsic_code)?.shipments_jpy ?? null, nat.get("E")?.shipments_jpy ?? null),
    }));
    return { total, list, vaField, vaLabel: hasVa ? "付加価値額" : "粗付加価値額", national: nat.get("E") };
  }, [rows, area]);

  if (!area || !view || !view.total) {
    return <div className="page stack"><Panel title="製造品出荷額等・付加価値額" testId="output-panel"><NoData note="産業中分類別の出荷額・付加価値額が取り込まれていません" /></Panel></div>;
  }
  const { total, list, vaField, vaLabel } = view;
  const prov = provOf(d.sources, total);
  const src = d.sources.get(MFG_OUTPUT_SOURCE);
  const hiddenShip = list.filter((x) => isSuppressed(x.r, "shipments_jpy"));
  const ranked = list.filter((x) => x.r.shipments_jpy != null).sort((a, b) => b.r.shipments_jpy! - a.r.shipments_jpy!);
  const option = {
    grid: { left: 190, right: 70, top: 6, bottom: 24 },
    xAxis: { type: "value" as const, axisLabel: { formatter: (v: number) => `${num(v / 1e8)}億円` } },
    yAxis: { type: "category" as const, inverse: true, data: ranked.map((x) => x.name), axisLabel: { fontSize: 11, width: 180, overflow: "truncate" as const } },
    tooltip: { trigger: "axis" as const, axisPointer: { type: "shadow" as const }, valueFormatter: (v: any) => yen(v) },
    series: [{ type: "bar" as const, data: ranked.map((x) => x.r.shipments_jpy), itemStyle: { color: "#2f6690" }, label: { show: true, position: "right" as const, fontSize: 10, formatter: (p: any) => yen(p.value) } }],
  };
  /** 金額・件数のセル。秘匿は「秘匿」、公表なしは「—」 */
  const cell = (r: AreaStat, f: Field, money = true) =>
    isSuppressed(r, f)
      ? <td className="n muted" title="統計表で秘匿(X)とされている値です。逆算や按分はしていません" data-suppressed>秘匿</td>
      : <Td prov={prov}>{money ? yen(r[f]) : num(r[f])}</Td>;
  const kpi = (label: string, f: Field, money = true) => (
    <div className="stat" key={f}>
      <span className="muted">{label}</span>
      <b title={prov.text}>{isSuppressed(total, f) ? "秘匿" : total[f] == null ? "公表なし" : money ? yen(total[f]) : num(total[f])}</b>
    </div>
  );
  const exportCsv = () => downloadCsv(`mfg_output_${d.region.id}_${area.code}.csv`, [
    ["地域", "産業中分類コード", "産業中分類", "年(実績)", "事業所数", "従業者数", "製造品出荷額等(円)", "付加価値額(円)", "粗付加価値額(円)", "出典"],
    ...[total, ...list.map((x) => x.r)].map((r) => [area.name, r.jsic_code, r.jsic_code === "E" ? "製造業計" : JSIC_MFG_NAMES[r.jsic_code] ?? "", r.year,
      csvValue(r, "establishments"), csvValue(r, "employees"), csvValue(r, "shipments_jpy"), csvValue(r, "value_added_jpy"), csvValue(r, "gross_value_added_jpy"), src?.title ?? r.source_id]),
  ]);

  return (
    <div className="page stack">
      <Panel title={`製造品出荷額等・付加価値額(${total.year}年実績)`} prov={prov} testId="output-panel"
        actions={<button type="button" className="link" onClick={exportCsv} data-testid="output-csv">CSVで書き出す</button>}>
        {areas.length > 1 && (
          <div className="chips" role="group" aria-label="集計する地域" data-testid="output-area">
            {areas.map((a) => <button type="button" key={a.code} className={"chip" + (a.code === area.code ? " on" : "")} aria-pressed={a.code === area.code} onClick={() => setPicked(a.code)}>{a.level === "市" ? `${a.name}全体` : a.name}</button>)}
          </div>
        )}
        <div className="stats" data-testid="output-kpi">
          {kpi("事業所数", "establishments", false)}
          {kpi("従業者数(人)", "employees", false)}
          {kpi("製造品出荷額等", "shipments_jpy")}
          {kpi("付加価値額", "value_added_jpy")}
          {kpi("粗付加価値額", "gross_value_added_jpy")}
        </div>
        <p className="note">{area.name}の製造業計。{total.value_added_jpy == null && !isSuppressed(total, "value_added_jpy") && "付加価値額は都道府県と政令指定都市の単位でしか公表されていないため、ここでは粗付加価値額だけを載せています(定義が違うので、付加価値額の代わりには使えません)。"}個人経営の事業所は調査の対象外で、事業所数と従業者数は地図の画面(経済センサス)より少なくなります。</p>
      </Panel>
      <div className="grid2">
        <Panel title="産業中分類別の製造品出荷額等" prov={prov}>
          <Chart option={option} height={Math.max(160, ranked.length * 19 + 40)} testId="output-chart" />
          {hiddenShip.length > 0 && <p className="note" data-testid="output-hidden">秘匿のため棒が無い分類:{hiddenShip.map((x) => x.name).join("、")}</p>}
        </Panel>
        <Panel title="産業中分類別の表" prov={prov}>
          <div className="scroll">
            <table className="t small" data-testid="output-table">
              <thead><tr><th>産業中分類</th><th className="n">事業所数</th><th className="n">従業者数</th><th className="n">製造品出荷額等</th><th className="n">構成比</th><th className="n" title="出荷額の構成比を、全国の構成比で割った値">特化係数(出荷額)</th><th className="n">{vaLabel}</th></tr></thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.r.jsic_code}>
                    <th>{x.r.jsic_code} {x.name}</th>
                    {cell(x.r, "establishments", false)}{cell(x.r, "employees", false)}{cell(x.r, "shipments_jpy")}
                    <td className="n">{x.share == null ? "—" : `${(x.share * 100).toFixed(1)}%`}</td>
                    <td className="n">{num(x.lq, 2)}</td>
                    {cell(x.r, vaField)}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th>製造業計</th>{cell(total, "establishments", false)}{cell(total, "employees", false)}{cell(total, "shipments_jpy")}<td className="n">100%</td><td className="n">—</td>{cell(total, vaField)}</tr></tfoot>
            </table>
          </div>
          <p className="note">「秘匿」は統計表で X とされた値で、逆算や按分はしていません。「—」は該当なし、または公表されていない値です。秘匿の分類があるため、中分類を足しても製造業計には一致しません。{vaField === "value_added_jpy" ? "付加価値額は負になることがあります。" : ""}特化係数は出荷額の構成比を全国の構成比で割った値で、1を超えると全国より比重が大きいことを示します。</p>
          <p className="note">出典:{src?.url ? <a href={src.url} target="_blank" rel="noreferrer">{src.title}</a> : src?.title ?? MFG_OUTPUT_SOURCE}。地図の画面の事業所数・特化係数(経済センサス、従業者数ベース)とは調査も年も違うので、数字は一致しません。</p>
        </Panel>
      </div>
    </div>
  );
}
