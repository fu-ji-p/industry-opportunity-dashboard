import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMPLOYEE_BAND_MID, Reference, SupplyData, ThemeData, type Scenario } from "@kid/schema";
import { describe, expect, it } from "vitest";
import {
  buildSankey, buildTree, cagr, compute, demandUnits, explodeBom, learningPrice, locationQuotient, opportunityScores, supplyCapacity,
  DEFAULT_SCORING, type SupplyUnit,
} from "../src/index";

const prov = { source_id: "test", retrieved_at: "2026-12-04", is_synthetic: true, confidence: "sample" as const };
const scenario = (over: Partial<Scenario> = {}): Scenario => ({ id: "s", name: "s", actor_multipliers: {}, ramp_shift_years: {}, cycle_overrides: {}, captive_overrides: {}, ...over });

/** 7.8節の検算例 */
function example(over: { cycle?: number | null; learning?: number | null } = {}) {
  const theme = ThemeData.parse({
    theme: { id: "t", name: "t", unit_label: "台" },
    period: { start: 2026, end: 2040 },
    actors: [{ ...prov, id: "A", theme_id: "t", name: "需要家A", type: "x", location: "x" }],
    products: [{ ...prov, id: "P", theme_id: "t", name: "製品P", unit: "台", replacement_cycle_years: over.cycle ?? null }],
    demand_plans: [
      { ...prov, actor_id: "A", product_id: "P", year: 2028, units: 10 },
      { ...prov, actor_id: "A", product_id: "P", year: 2029, units: 20 },
    ],
    components: [{ ...prov, id: "C", parent_id: null, name: "部品C", unit_price_jpy: 1_000_000, learning_rate: over.learning ?? null }],
    bom: [{ ...prov, product_id: "P", component_id: "C", qty_per_unit: 4 }],
    process_requirements: [{ ...prov, component_id: "C", capability_id: "K", hours_per_unit: 100 }],
    captive_shares: [{ ...prov, actor_id: "A", component_id: "C", share: 0.25 }],
    sourcing_tiers: [],
    scenarios: [scenario()],
  });
  const supply: SupplyUnit[] = [
    { id: "e1", employees: 20, capabilities: [{ capability_id: "K" }] },
    { id: "e2", employees: 10, capabilities: [{ capability_id: "K" }] },
  ];
  const caps = [{ id: "K", hours_per_employee_year: 1600 }];
  return { theme, supply, caps };
}

describe("7.8 検算例", () => {
  const { theme, supply, caps } = example();
  const r = compute(theme, scenario({ actor_multipliers: { A: 1.5 } }), supply, caps, { newDemandShare: 0.1 });
  const i = r.years.indexOf(2029);
  const k = r.capabilities[0];
  it("U = 30", () => expect(r.demand[0].units[i]).toBeCloseTo(30, 9));
  it("Q = 120 個", () => expect(r.leaves[0].qty[i]).toBeCloseTo(120, 9));
  it("V = 1億2,000万円", () => expect(r.leaves[0].value[i]).toBeCloseTo(120_000_000, 3));
  it("V_addressable = 9,000万円", () => expect(r.leaves[0].addressableValue[i]).toBeCloseTo(90_000_000, 3));
  it("H = 9,000 時間", () => expect(k.requiredHours[i]).toBeCloseTo(9000, 6));
  it("S = 4,800 時間", () => expect(k.supplyHours).toBeCloseTo(4800, 6));
  it("F = 0.5333", () => expect(k.fulfillment[i]).toBeCloseTo(0.5333, 4));
  it("GapHours = 4,200 時間", () => expect(k.gapHours[i]).toBeCloseTo(4200, 6));
  it("GapValue = 4,200万円", () => expect(k.gapValue[i]).toBeCloseTo(42_000_000, 3));
  it("2028年は U = 15、需要のない2027年は 0", () => {
    expect(r.demand[0].units[r.years.indexOf(2028)]).toBeCloseTo(15, 9);
    expect(r.demand[0].units[r.years.indexOf(2027)]).toBe(0);
  });
});

describe("7.1 需要数量", () => {
  const years = Array.from({ length: 15 }, (_, i) => 2026 + i);
  const base = (y: number) => ({ 2028: 10, 2029: 20 } as Record<number, number>)[y] ?? 0;
  it("更新サイクル:L年前の数量が再び発生し、更新分もさらに更新される", () => {
    const { units, newUnits } = demandUnits(base, years, 1, 0, 5);
    expect(units[years.indexOf(2028)]).toBe(10);
    expect(units[years.indexOf(2033)]).toBe(10);
    expect(units[years.indexOf(2034)]).toBe(20);
    expect(units[years.indexOf(2038)]).toBe(10);
    expect(units[years.indexOf(2039)]).toBe(20);
    expect(newUnits[years.indexOf(2033)]).toBe(0);
  });
  it("更新サイクル未設定なら更新需要は 0", () => {
    expect(demandUnits(base, years, 1, 0, null).units.reduce((s, x) => s + x, 0)).toBe(30);
  });
  it("年のずれ:+2年で後ろへ、−1年で前へ動く", () => {
    const later = demandUnits(base, years, 1, 2, null).units;
    expect(later[years.indexOf(2028)]).toBe(0);
    expect(later[years.indexOf(2030)]).toBe(10);
    expect(later[years.indexOf(2031)]).toBe(20);
    const earlier = demandUnits(base, years, 1, -1, null).units;
    expect(earlier[years.indexOf(2027)]).toBe(10);
    expect(earlier[years.indexOf(2028)]).toBe(20);
  });
  it("倍率 0 なら需要ゼロ", () => {
    expect(demandUnits(base, years, 0, 0, 5).units.every((x) => x === 0)).toBe(true);
  });
  it("compute でもシナリオの更新サイクルと年のずれが効く", () => {
    const { theme, supply, caps } = example();
    const r = compute(theme, scenario({ cycle_overrides: { P: 4 }, ramp_shift_years: { A: 1 } }), supply, caps);
    const u = r.demand[0].units;
    expect(u[r.years.indexOf(2028)]).toBe(0);
    expect(u[r.years.indexOf(2029)]).toBe(10);
    expect(u[r.years.indexOf(2030)]).toBe(20);
    expect(u[r.years.indexOf(2033)]).toBe(10);
    expect(u[r.years.indexOf(2034)]).toBe(20);
  });
  it("期間より前に前倒しされた需要も更新分として期間内に現れる", () => {
    const { theme, supply, caps } = example({ cycle: 5 });
    const r = compute(theme, scenario({ ramp_shift_years: { A: -3 } }), supply, caps); // 2025年に10、2026年に20
    expect(r.demand[0].units[r.years.indexOf(2026)]).toBe(20);
    expect(r.demand[0].units[r.years.indexOf(2030)]).toBe(10);
  });
});

describe("7.2 部品数量と金額", () => {
  it("学習率:累積数量が2倍になるごとに単価が (1−r) 倍になる", () => {
    expect(learningPrice(100, 40, 40, 0.2)).toBeCloseTo(100, 9);
    expect(learningPrice(100, 80, 40, 0.2)).toBeCloseTo(80, 9);
    expect(learningPrice(100, 160, 40, 0.2)).toBeCloseTo(64, 9);
  });
  it("学習率が未設定なら単価は一定、X0 は最小 1", () => {
    expect(learningPrice(100, 500, 40, null)).toBe(100);
    expect(learningPrice(100, 2, 0.5, 0.5)).toBeCloseTo(50, 9);
  });
  it("compute:2028年(累積40個)を基準に2029年(累積120個)の単価が下がる", () => {
    const { theme, supply, caps } = example({ learning: 0.2 });
    const r = compute(theme, scenario(), supply, caps);
    const l = r.leaves[0];
    expect(l.price[r.years.indexOf(2028)]).toBeCloseTo(1_000_000, 3);
    expect(l.price[r.years.indexOf(2029)]).toBeCloseTo(1_000_000 * Math.pow(3, Math.log2(0.8)), 3);
    expect(l.value[r.years.indexOf(2029)]).toBeCloseTo(80 * l.price[r.years.indexOf(2029)], 3);
  });
  it("階層をたどって数量を掛け合わせる", () => {
    const q = explodeBom({
      components: [
        { ...prov, id: "S", parent_id: null, name: "S", qty_per_parent: 1, unit_price_jpy: null, learning_rate: null },
        { ...prov, id: "M", parent_id: "S", name: "M", qty_per_parent: 3, unit_price_jpy: null, learning_rate: null },
        { ...prov, id: "L", parent_id: "M", name: "L", qty_per_parent: 5, unit_price_jpy: 10, learning_rate: null },
      ],
      bom: [{ ...prov, product_id: "P", component_id: "S", qty_per_unit: 2 }],
    });
    expect(q.get("P")!.get("S")).toBe(2);
    expect(q.get("P")!.get("M")).toBe(6);
    expect(q.get("P")!.get("L")).toBe(30);
  });
});

describe("7.3〜7.4 獲得可能需要と供給能力", () => {
  it("需要ゼロなら H = 0、F = 1、不足は 0", () => {
    const { theme, supply, caps } = example();
    const r = compute(theme, scenario({ actor_multipliers: { A: 0 } }), supply, caps);
    const k = r.capabilities[0];
    expect(k.requiredHours.every((x) => x === 0)).toBe(true);
    expect(k.fulfillment.every((x) => x === 1)).toBe(true);
    expect(k.gapHours.every((x) => x === 0)).toBe(true);
    expect(k.gapValue.every((x) => x === 0)).toBe(true);
    expect(r.totals.value.every((x) => x === 0)).toBe(true);
    expect(opportunityScores(r, theme)[0].parts.gap_value).toBe(0);
  });
  it("内製比率の上書きが数量と金額の両方に効く", () => {
    const { theme, supply, caps } = example();
    const r = compute(theme, scenario({ captive_overrides: { A: 1 } }), supply, caps);
    expect(r.totals.addressableValue.every((x) => x === 0)).toBe(true);
    expect(r.capabilities[0].requiredHours.every((x) => x === 0)).toBe(true);
    expect(r.totals.captiveValue[r.years.indexOf(2029)]).toBeCloseTo(80_000_000, 3);
  });
  it("能力が複数ある事業所は従業者を等分し、capacity_hours_per_year があれば優先する", () => {
    const caps = [{ id: "K", hours_per_employee_year: 1600 }, { id: "J", hours_per_employee_year: 1000 }];
    const s = supplyCapacity(
      [
        { id: "e1", employees: 20, capabilities: [{ capability_id: "K" }, { capability_id: "J" }] },
        { id: "e2", employees: 99, capabilities: [{ capability_id: "K", capacity_hours_per_year: 5000 }] },
      ],
      caps,
      { newDemandShare: 0.1 },
    );
    expect(s.get("K")!.hours).toBeCloseTo(10 * 1600 * 0.1 + 5000 * 0.1, 6);
    expect(s.get("J")!.hours).toBeCloseTo(10 * 1000 * 0.1, 6);
    expect(s.get("K")!.establishments).toBe(2);
  });
  it("供給が十分なら F は 1 で頭打ち", () => {
    const { theme, caps } = example();
    const r = compute(theme, scenario(), [{ id: "big", employees: 10000, capabilities: [{ capability_id: "K" }] }], caps);
    expect(Math.max(...r.capabilities[0].fulfillment)).toBe(1);
    expect(r.capabilities[0].gapValue.every((x) => x === 0)).toBe(true);
  });
});

describe("7.5 機会スコア", () => {
  it("年平均成長率", () => {
    expect(cagr([0, 100, 0, 121])).toBeCloseTo(0.1, 9);
    expect(cagr([0, 0, 5])).toBe(0);
    expect(cagr([])).toBe(0);
  });
  it("重みどおりに 0〜100 点になる(検算例:不足額1、伸び1、集積1、確度0 → 80点)", () => {
    const { theme, supply, caps } = example();
    const r = compute(theme, scenario({ actor_multipliers: { A: 1.5 } }), supply, caps);
    const s = opportunityScores(r, theme, DEFAULT_SCORING)[0];
    expect(s.parts).toEqual({ gap_value: 1, growth: 1, cluster: 1, confidence: 0 });
    expect(s.score).toBeCloseTo(80, 9);
    expect(s.gapValueTotal).toBeCloseTo(42_000_000, 3); // 2028年は H=4,500 < S=4,800 で不足なし
  });
  it("前提の確度が official なら確度の要素は 1", () => {
    const { theme, supply, caps } = example();
    const t = structuredClone(theme);
    for (const rows of [t.demand_plans, t.components, t.process_requirements]) for (const r of rows) { r.is_synthetic = false; r.confidence = "official"; }
    const r = compute(t, scenario({ actor_multipliers: { A: 1.5 } }), supply, caps);
    expect(opportunityScores(r, t)[0].parts.confidence).toBeCloseTo(1, 9);
  });
});

describe("7.6 サンキー図と 4.3 ツリー", () => {
  const { theme, supply, caps } = example();
  const r = compute(theme, scenario({ actor_multipliers: { A: 1.5 } }), supply, caps);
  const i = r.years.indexOf(2029);
  const names = { capability: (id: string) => `能力${id}` };
  it("市内分 = 獲得可能分 × F、内製分と域外分を合わせて総額に一致する", () => {
    const s = buildSankey(r, theme, i, "value", names);
    const to = (t: string) => s.links.filter((l) => l.target === t).reduce((x, l) => x + l.value, 0);
    expect(to("市内")).toBeCloseTo(90_000_000 * (4800 / 9000), 3);
    expect(to("内製・系列")).toBeCloseTo(30_000_000, 3);
    expect(to("国内")).toBeCloseTo(42_000_000, 3); // sourcing_tiers が無ければ国内
    expect(to("市内") + to("内製・系列") + to("国内")).toBeCloseTo(120_000_000, 3);
    // 対象地域の中を表す名前は差し替えられる(大田区では「区内」)。金額は変わらない
    const ku = buildSankey(r, theme, i, "value", { ...names, local: "区内" });
    const toKu = (t: string) => ku.links.filter((l) => l.target === t).reduce((x, l) => x + l.value, 0);
    expect(toKu("区内")).toBeCloseTo(to("市内"), 6);
    expect(toKu("市内")).toBe(0);
    expect(s.links.find((l) => l.source === "需要家A")!.value).toBeCloseTo(120_000_000, 3);
  });
  it("数量表示は必要工程時間で流す", () => {
    const s = buildSankey(r, theme, i, "hours", names);
    expect(s.links.find((l) => l.source === "需要家A")!.value).toBeCloseTo(12000, 6);
  });
  it("ツリー:製品 → 部品 → 工程 の数量と金額", () => {
    const [p] = buildTree(r, theme, names);
    expect(p.qty[i]).toBe(30);
    expect(p.value[i]).toBeCloseTo(120_000_000, 3);
    expect(p.children[0].qty[i]).toBe(120);
    expect(p.children[0].children[0].qty[i]).toBe(12000);
  });
});

describe("7.7 特化係数", () => {
  it("定義どおり", () => expect(locationQuotient(200, 1000, 1000, 10000)).toBeCloseTo(2, 9));
  it("分母が無ければ null", () => {
    expect(locationQuotient(1, 0, 1, 1)).toBeNull();
    expect(locationQuotient(null, 1, 1, 1)).toBeNull();
  });
});

describe("合成データの規模での性能", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/data");
  const load = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf-8"));
  it("再計算(展開・スコア・サンキー・ツリー)が 200 ミリ秒以内", () => {
    const theme = ThemeData.parse(load("themes/hydrogen.json"));
    // 性能の基準は合成データの規模(事業所500件)で測る。公開用の出力は実データに差し替わるので data/synthetic を読む
    const synthetic = JSON.parse(readFileSync(join(dir, "../../../../data/synthetic/kawasaki/supply.json"), "utf-8"));
    const supplyData = SupplyData.parse({ ...synthetic, facilities: [] });
    const ref = Reference.parse(load("kawasaki/reference.json"));
    const capsOf = new Map<string, { capability_id: string }[]>();
    for (const c of supplyData.establishment_capabilities) capsOf.set(c.establishment_id, [...(capsOf.get(c.establishment_id) ?? []), { capability_id: c.capability_id }]);
    const supply: SupplyUnit[] = supplyData.establishments.map((e) => ({ id: e.id, employees: e.employees ?? EMPLOYEE_BAND_MID[e.employee_band], capabilities: capsOf.get(e.id) ?? [] }));
    expect(supply.length).toBe(500);
    const names = { capability: (id: string) => id };
    const run = (m: number) => {
      const r = compute(theme, { ...theme.scenarios[0], actor_multipliers: { actor_a: m } }, supply, ref.capabilities);
      opportunityScores(r, theme, ref.scoring);
      buildSankey(r, theme, 6, "value", names);
      buildTree(r, theme, names);
      return r;
    };
    run(1); // 初回のJIT分を除く
    const times: number[] = [];
    for (let i = 0; i < 20; i++) { const t0 = performance.now(); run(0.5 + i * 0.1); times.push(performance.now() - t0); }
    const worst = Math.max(...times);
    console.log(`再計算の所要時間: 最大 ${worst.toFixed(2)} ms / 中央値 ${times.sort((a, b) => a - b)[10].toFixed(2)} ms`);
    expect(worst).toBeLessThan(200);
    const r = run(1);
    expect(r.totals.value.some((v) => v > 0)).toBe(true);
    expect(r.leaves.length).toBe(20);
  });
});
