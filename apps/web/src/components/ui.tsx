import { BarChart, LineChart, SankeyChart } from "echarts/charts";
import { AriaComponent, GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef, type ReactNode } from "react";
import type { Prov } from "../lib/format";

// 使うグラフだけを登録して配信サイズを抑える
echarts.use([BarChart, LineChart, SankeyChart, GridComponent, LegendComponent, TooltipComponent, AriaComponent, CanvasRenderer]);

/** 合成データに付ける「サンプル値」バッジ */
export const SampleBadge = ({ show = true }: { show?: boolean }) =>
  show ? <span className="badge sample" data-testid="sample-badge" title="合成データ。実データではありません">サンプル値</span> : null;

export const Estimate = () => <span className="badge estimate" title="従業者数からの粗い換算。カテゴリ間の相対比較として使ってください">概算</span>;

/** 数値。出典と取得日をツールチップで出し、合成データならバッジを付ける */
export function V({ children, prov, badge = true }: { children: ReactNode; prov: Prov; badge?: boolean }) {
  return (
    <span className={"v" + (prov.synthetic ? " syn" : "")} title={prov.text} data-synthetic={prov.synthetic || undefined}>
      {children}
      {badge && prov.synthetic && <SampleBadge />}
    </span>
  );
}

/** 表のセル用。バッジは行見出しに付け、セルには出典のツールチップと印だけを付ける */
export const Td = ({ children, prov, className = "" }: { children: ReactNode; prov: Prov; className?: string }) => (
  <td className={`n ${className}${prov.synthetic ? " syn" : ""}`} title={prov.text} data-synthetic={prov.synthetic || undefined}>{children}</td>
);

export function Panel({ title, prov, children, actions, estimate, testId }: { title: string; prov?: Prov; children: ReactNode; actions?: ReactNode; estimate?: boolean; testId?: string }) {
  return (
    <section className="panel" data-testid={testId}>
      <header>
        <h2 title={prov?.text}>{title}</h2>
        {prov?.synthetic && <SampleBadge />}
        {estimate && <Estimate />}
        <span className="spacer" />
        {actions}
      </header>
      {children}
    </section>
  );
}

export function Chart({ option, height = 280, testId, onClick }: { option: Record<string, unknown>; height?: number; testId?: string; onClick?: (p: any) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  useEffect(() => {
    const c = echarts.init(ref.current!, undefined, { renderer: "canvas" });
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(ref.current!);
    return () => { ro.disconnect(); c.dispose(); };
  }, []);
  useEffect(() => { chart.current?.setOption(option, true); }, [option]);
  useEffect(() => {
    const c = chart.current;
    if (!c || !onClick) return;
    c.on("click", onClick);
    return () => { c.off("click", onClick); };
  }, [onClick]);
  return <div ref={ref} style={{ height }} className="chart" data-testid={testId} />;
}

export const NoData = ({ note }: { note?: string }) => <div className="nodata">データ未取得{note ? `:${note}` : ""}</div>;
