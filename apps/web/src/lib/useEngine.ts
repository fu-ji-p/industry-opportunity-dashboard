import { buildSankey, buildTree, compute, opportunityScores, type EngineResult, type OpportunityScore, type SupplyUnit } from "@kid/engine";
import type { Scenario, ThemeData } from "@kid/schema";
import { useMemo } from "react";
import type { AppData } from "./data";
import { provOf, type Prov } from "./format";
import { useStore, type ScenarioState } from "./store";

/** 基準数量の編集分をテーマに反映する。編集した行は利用者の置いた前提として扱う */
export function applyPlanOverrides(theme: ThemeData, sc: ScenarioState): ThemeData {
  const keys = Object.keys(sc.plan_overrides);
  if (!keys.length) return theme;
  const plans = theme.demand_plans.filter((r) => !(`${r.actor_id}|${r.product_id}|${r.year}` in sc.plan_overrides));
  for (const k of keys) {
    const [actor_id, product_id, year] = k.split("|");
    const tpl = theme.demand_plans.find((r) => r.actor_id === actor_id && r.product_id === product_id) ?? theme.demand_plans[0];
    plans.push({ ...tpl, actor_id, product_id, year: Number(year), units: sc.plan_overrides[k], source_note: "画面で編集した値" });
  }
  return { ...theme, demand_plans: plans };
}

export interface EngineView {
  data: AppData;
  theme: ThemeData;
  scenario: ScenarioState;
  result: EngineResult;
  /** 基準シナリオ(一覧の先頭)の結果 */
  baseResult: EngineResult;
  scores: OpportunityScore[];
  yearIndex: number;
  capName: (id: string) => string;
  /** 計算結果の数値に付ける出典(需要側の前提と供給側データの両方) */
  prov: Prov;
  elapsedMs: number;
}

export function useEngine(): EngineView | null {
  const { data, themeId, scenarios, activeId, wards, u, g, year } = useStore();
  return useMemo(() => {
    if (!data || !themeId) return null;
    const t0 = performance.now();
    const theme0 = data.themes[themeId];
    const list = scenarios[themeId];
    const scenario = list.find((s) => s.id === activeId[themeId]) ?? list[0];
    const supply: SupplyUnit[] = data.establishments
      .filter((e) => !wards.length || wards.includes(e.ward))
      .map((e) => ({ id: e.id, employees: e.employeesEst, capabilities: e.caps.map((c) => ({ capability_id: c.capability_id, capacity_hours_per_year: c.capacity_hours_per_year })) }));
    const opts = { newDemandShare: u, hoursPerEmployeeYear: g };
    const theme = applyPlanOverrides(theme0, scenario);
    const result = compute(theme, scenario as Scenario, supply, data.reference.capabilities, opts);
    const base = list[0];
    const baseResult = base.id === scenario.id ? result : compute(applyPlanOverrides(theme0, base), base as Scenario, supply, data.reference.capabilities, opts);
    const scores = opportunityScores(result, theme, data.reference.scoring);
    const capName = (id: string) => data.capabilities.get(id)?.name ?? id;
    const prov = provOf(data.sources, theme.demand_plans[0], theme.components[0], data.supply.establishments[0]);
    return {
      data, theme, scenario, result, baseResult, scores, capName, prov,
      yearIndex: Math.max(0, result.years.indexOf(year)), elapsedMs: performance.now() - t0,
    };
  }, [data, themeId, scenarios, activeId, wards, u, g, year]);
}

export { buildSankey, buildTree };
