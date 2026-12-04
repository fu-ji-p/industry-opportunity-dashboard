/**
 * 計算エンジン(仕様書7章)。すべて副作用のない純粋関数。
 *
 * 記号 a:需要家 p:製品 c:部品(階層の末端) k:能力カテゴリ t:年
 * 流れ 需要数量 → 部品数量 → 金額 → 獲得可能需要 → 必要工程時間 → 市内供給能力との差
 */
import type { Confidence, Scenario, Scoring, ThemeData, Tier } from "@kid/schema";

/* ------------------------------------------------------------------ */
/* 入力                                                                */
/* ------------------------------------------------------------------ */

/** 市内事業所1件ぶんの供給能力の入力 */
export interface SupplyUnit {
  id: string;
  /** 従業者数 E[e](規模区分の中央値または実数) */
  employees: number;
  capabilities: { capability_id: string; capacity_hours_per_year?: number | null }[];
}

export interface CapabilityParam {
  id: string;
  /** 従業者1人あたりの年間工程時間 g[k] */
  hours_per_employee_year: number;
}

export interface EngineOptions {
  /** 新規需要に向けられる割合 u(既定 0.1) */
  newDemandShare: number;
  /** 指定すると全カテゴリの g[k] をこの値で上書きする(設定画面用) */
  hoursPerEmployeeYear?: number | null;
}

export const DEFAULT_OPTIONS: EngineOptions = { newDemandShare: 0.1, hoursPerEmployeeYear: null };

export const DEFAULT_SCORING: Scoring = {
  weights: { gap_value: 0.4, growth: 0.2, cluster: 0.2, confidence: 0.2 },
  growth_cap: 0.3,
  confidence_scores: { official: 1, reported: 0.7, estimated: 0.4, sample: 0 },
};

export const TIERS: Tier[] = ["市内", "周辺圏", "国内", "海外"];
export const CAPTIVE_NODE = "内製・系列";
export const NO_PROCESS = "(工程未設定)";

/** 期間より前に始まった需要の更新分と、前倒しされた需要を拾うための助走年数 */
const LEAD_YEARS = 12;

/* ------------------------------------------------------------------ */
/* 7.1 需要数量                                                        */
/* ------------------------------------------------------------------ */

export interface DemandSeries {
  actor_id: string;
  product_id: string;
  /** 新規需要 new[a,p,t] */
  newUnits: number[];
  /** 総需要 U[a,p,t] = new + 更新需要 */
  units: number[];
}

/**
 * new[a,p,t] = m[a] × base[a,p, t − d[a]]
 * U[a,p,t]   = new[a,p,t] + U[a,p, t − L[p]]
 *
 * @param years 計算する年の並び(連続した昇順)
 */
export function demandUnits(
  base: (year: number) => number,
  years: number[],
  multiplier = 1,
  shiftYears = 0,
  cycleYears: number | null = null,
): { newUnits: number[]; units: number[] } {
  const L = cycleYears && cycleYears > 0 ? Math.max(1, Math.round(cycleYears)) : null;
  const newUnits = years.map((t) => multiplier * base(t - shiftYears));
  const units: number[] = [];
  for (let i = 0; i < years.length; i++) {
    const renewal = L !== null && i - L >= 0 ? units[i - L] : 0;
    units.push(newUnits[i] + renewal);
  }
  return { newUnits, units };
}

/* ------------------------------------------------------------------ */
/* 7.2 部品数量と金額                                                  */
/* ------------------------------------------------------------------ */

/**
 * q[p,c]:製品1単位あたりの末端部品の数量。
 * bom の行は階層のどの段を指してもよく、そこから末端まで qty_per_parent を掛け合わせる。
 * 戻り値は product_id → component_id(中間の段も含む)→ 数量。
 */
export function explodeBom(theme: Pick<ThemeData, "components" | "bom">): Map<string, Map<string, number>> {
  const children = new Map<string, ThemeData["components"]>();
  for (const c of theme.components) {
    if (c.parent_id) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), c]);
  }
  const out = new Map<string, Map<string, number>>();
  const walk = (acc: Map<string, number>, id: string, qty: number, depth: number) => {
    if (depth > 20) throw new Error(`components の階層が循環している: ${id}`);
    acc.set(id, (acc.get(id) ?? 0) + qty);
    for (const ch of children.get(id) ?? []) walk(acc, ch.id, qty * (ch.qty_per_parent ?? 1), depth + 1);
  };
  for (const row of theme.bom) {
    const acc = out.get(row.product_id) ?? new Map<string, number>();
    out.set(row.product_id, acc);
    walk(acc, row.component_id, row.qty_per_unit, 0);
  }
  return out;
}

/**
 * P[c,t] = P0[c] × (X[c,t] / X0[c]) ^ log2(1 − r[c])
 * X:累積数量、X0:最初に需要が発生した年の累積数量(最小1)、r:学習率。
 */
export function learningPrice(p0: number, cumulative: number, cumulativeAtStart: number, learningRate: number | null | undefined): number {
  if (!learningRate || cumulative <= 0) return p0;
  const x0 = Math.max(1, cumulativeAtStart);
  const x = Math.max(cumulative, x0);
  return p0 * Math.pow(x / x0, Math.log2(1 - learningRate));
}

/* ------------------------------------------------------------------ */
/* 7.4 市内供給能力                                                    */
/* ------------------------------------------------------------------ */

export interface CapabilitySupply {
  capability_id: string;
  /** S[k]:新規需要に向けられる年間工程時間 */
  hours: number;
  /** 当該能力を持つ市内事業所数 */
  establishments: number;
}

/**
 * S[k] = Σ_e ( E[e] / n[e] ) × g[k] × u
 * 事業所に capacity_hours_per_year があれば (E/n)×g の代わりにその値を使う(u は掛ける)。
 */
export function supplyCapacity(units: SupplyUnit[], capabilities: CapabilityParam[], options: EngineOptions = DEFAULT_OPTIONS): Map<string, CapabilitySupply> {
  const out = new Map<string, CapabilitySupply>();
  for (const k of capabilities) out.set(k.id, { capability_id: k.id, hours: 0, establishments: 0 });
  const g = new Map(capabilities.map((k) => [k.id, options.hoursPerEmployeeYear ?? k.hours_per_employee_year]));
  for (const e of units) {
    const n = e.capabilities.length;
    if (!n) continue;
    for (const c of e.capabilities) {
      const s = out.get(c.capability_id);
      if (!s) continue;
      const gross = c.capacity_hours_per_year != null ? c.capacity_hours_per_year : (e.employees / n) * (g.get(c.capability_id) ?? 0);
      s.hours += gross * options.newDemandShare;
      s.establishments += 1;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 全体の計算                                                          */
/* ------------------------------------------------------------------ */

export interface Flow {
  actor_id: string;
  product_id: string;
  component_id: string;
  /** Q の内訳(需要家×製品×末端部品) */
  qty: number[];
  /** V の内訳 */
  value: number[];
  /** 内製・系列で確保される割合 s[a,c] */
  captiveShare: number;
}

export interface LeafResult {
  component_id: string;
  name: string;
  parent_id: string | null;
  /** 最上位のサブシステム(サンキー図の「部品群」) */
  group_id: string;
  group_name: string;
  qty: number[];
  price: number[];
  value: number[];
  captiveValue: number[];
  addressableValue: number[];
  /** 必要工程時間(内製分も含む全量) = Q × Σ_k h[c,k] */
  hours: number[];
  is_synthetic: boolean;
  confidence: Confidence;
}

export interface CapabilityResult {
  capability_id: string;
  /** H[k,t]:獲得可能な需要の必要工程時間 */
  requiredHours: number[];
  /** S[k] */
  supplyHours: number;
  /** F[k,t]:充足率 */
  fulfillment: number[];
  gapHours: number[];
  gapValue: number[];
  /** Σ V_addressable × w[c,k] */
  addressableValue: number[];
  establishments: number;
}

export interface EngineResult {
  years: number[];
  demand: DemandSeries[];
  flows: Flow[];
  leaves: LeafResult[];
  capabilities: CapabilityResult[];
  totals: { units: number[]; value: number[]; captiveValue: number[]; addressableValue: number[]; hours: number[] };
  /** h[c,k] と w[c,k](サンキー図・ツリー用) */
  process: Map<string, { capability_id: string; hours: number; weight: number; confidence: Confidence }[]>;
  /** q[p, 部品(中間の段を含む)] */
  bom: Map<string, Map<string, number>>;
}

const zeros = (n: number) => new Array<number>(n).fill(0);
const key = (...xs: (string | number)[]) => xs.join("|");

export function compute(
  theme: ThemeData,
  scenario: Scenario,
  supply: SupplyUnit[],
  capabilities: CapabilityParam[],
  options: EngineOptions = DEFAULT_OPTIONS,
): EngineResult {
  const years: number[] = [];
  for (let y = theme.period.start; y <= theme.period.end; y++) years.push(y);
  const ext: number[] = [];
  for (let y = theme.period.start - LEAD_YEARS; y <= theme.period.end; y++) ext.push(y);
  const off = LEAD_YEARS;
  const N = years.length;
  const NE = ext.length;

  /* 7.1 */
  const baseMap = new Map<string, number>();
  for (const r of theme.demand_plans) baseMap.set(key(r.actor_id, r.product_id, r.year), (baseMap.get(key(r.actor_id, r.product_id, r.year)) ?? 0) + r.units);
  const pairs = new Set(theme.demand_plans.map((r) => key(r.actor_id, r.product_id)));
  const productById = new Map(theme.products.map((p) => [p.id, p]));
  const extDemand = new Map<string, { newUnits: number[]; units: number[] }>();
  const demand: DemandSeries[] = [];
  for (const a of theme.actors) {
    for (const p of theme.products) {
      if (!pairs.has(key(a.id, p.id))) continue;
      const L = p.id in scenario.cycle_overrides ? scenario.cycle_overrides[p.id] : productById.get(p.id)?.replacement_cycle_years ?? null;
      const d = demandUnits((y) => baseMap.get(key(a.id, p.id, y)) ?? 0, ext, scenario.actor_multipliers[a.id] ?? 1, scenario.ramp_shift_years[a.id] ?? 0, L);
      extDemand.set(key(a.id, p.id), d);
      demand.push({ actor_id: a.id, product_id: p.id, newUnits: d.newUnits.slice(off), units: d.units.slice(off) });
    }
  }

  /* 7.2 */
  const bom = explodeBom(theme);
  const compById = new Map(theme.components.map((c) => [c.id, c]));
  const hasChild = new Set(theme.components.map((c) => c.parent_id).filter(Boolean) as string[]);
  const leaves = theme.components.filter((c) => !hasChild.has(c.id));
  const groupOf = (id: string) => {
    let c = compById.get(id)!;
    for (let i = 0; i < 20 && c.parent_id; i++) c = compById.get(c.parent_id)!;
    return c;
  };

  // 累積数量 X[c,t](全需要家の合計、助走期間を含む)
  const extQty = new Map<string, number[]>(); // a|p|c → Q(ext)
  const totalExt = new Map<string, number[]>(); // c → Σ Q(ext)
  for (const [ap, d] of extDemand) {
    const [, pid] = ap.split("|");
    const q = bom.get(pid);
    if (!q) continue;
    for (const c of leaves) {
      const per = q.get(c.id);
      if (!per) continue;
      const arr = d.units.map((u) => u * per);
      extQty.set(key(ap, c.id), arr);
      const tot = totalExt.get(c.id) ?? zeros(NE);
      for (let i = 0; i < NE; i++) tot[i] += arr[i];
      totalExt.set(c.id, tot);
    }
  }
  const price = new Map<string, number[]>();
  for (const c of leaves) {
    const tot = totalExt.get(c.id) ?? zeros(NE);
    const p0 = c.unit_price_jpy ?? 0;
    let cum = 0;
    let x0 = 0;
    const arr = zeros(NE);
    for (let i = 0; i < NE; i++) {
      cum += tot[i];
      if (x0 === 0 && cum > 0) x0 = cum;
      arr[i] = learningPrice(p0, cum, x0, c.learning_rate);
    }
    price.set(c.id, arr.slice(off));
  }

  /* 7.3 */
  const captiveMap = new Map(theme.captive_shares.map((r) => [key(r.actor_id, r.component_id), r.share]));
  const captive = (a: string, c: string) => (a in scenario.captive_overrides ? scenario.captive_overrides[a] : captiveMap.get(key(a, c)) ?? 0);

  const flows: Flow[] = [];
  for (const [k3, arr] of extQty) {
    const [a, p, c] = k3.split("|");
    const pr = price.get(c)!;
    const qty = arr.slice(off);
    flows.push({ actor_id: a, product_id: p, component_id: c, qty, value: qty.map((q, i) => q * pr[i]), captiveShare: captive(a, c) });
  }

  /* 7.4 工程 */
  const process: EngineResult["process"] = new Map();
  for (const r of theme.process_requirements) {
    if (!r.hours_per_unit) continue;
    process.set(r.component_id, [...(process.get(r.component_id) ?? []), { capability_id: r.capability_id, hours: r.hours_per_unit, weight: 0, confidence: r.confidence }]);
  }
  for (const list of process.values()) {
    const sum = list.reduce((s, x) => s + x.hours, 0);
    for (const x of list) x.weight = sum ? x.hours / sum : 0;
  }

  const leafResults: LeafResult[] = leaves.map((c) => {
    const g = groupOf(c.id);
    return {
      component_id: c.id, name: c.name, parent_id: c.parent_id, group_id: g.id, group_name: g.name,
      qty: zeros(N), price: price.get(c.id)!, value: zeros(N), captiveValue: zeros(N), addressableValue: zeros(N), hours: zeros(N),
      is_synthetic: c.is_synthetic, confidence: c.confidence,
    };
  });
  const leafIdx = new Map(leafResults.map((l, i) => [l.component_id, i]));

  const capIds = capabilities.map((k) => k.id);
  const H = new Map(capIds.map((k) => [k, zeros(N)]));
  const addrByCap = new Map(capIds.map((k) => [k, zeros(N)]));
  const totals = { units: zeros(N), value: zeros(N), captiveValue: zeros(N), addressableValue: zeros(N), hours: zeros(N) };
  for (const d of demand) for (let i = 0; i < N; i++) totals.units[i] += d.units[i];

  for (const f of flows) {
    const l = leafResults[leafIdx.get(f.component_id)!];
    const procs = process.get(f.component_id) ?? [];
    const hoursPer = procs.reduce((s, x) => s + x.hours, 0);
    for (let i = 0; i < N; i++) {
      const v = f.value[i];
      const q = f.qty[i];
      l.qty[i] += q;
      l.value[i] += v;
      l.captiveValue[i] += v * f.captiveShare;
      l.addressableValue[i] += v * (1 - f.captiveShare);
      l.hours[i] += q * hoursPer;
      totals.value[i] += v;
      totals.captiveValue[i] += v * f.captiveShare;
      totals.addressableValue[i] += v * (1 - f.captiveShare);
      totals.hours[i] += q * hoursPer;
      for (const pr of procs) {
        const h = H.get(pr.capability_id);
        if (!h) continue;
        h[i] += q * (1 - f.captiveShare) * pr.hours;
        addrByCap.get(pr.capability_id)![i] += v * (1 - f.captiveShare) * pr.weight;
      }
    }
  }

  const S = supplyCapacity(supply, capabilities, options);
  const capResults: CapabilityResult[] = capIds.map((k) => {
    const h = H.get(k)!;
    const s = S.get(k)!;
    const F = h.map((x) => (x > 0 ? Math.min(1, s.hours / x) : 1));
    return {
      capability_id: k, requiredHours: h, supplyHours: s.hours, fulfillment: F,
      gapHours: h.map((x) => Math.max(0, x - s.hours)),
      gapValue: addrByCap.get(k)!.map((v, i) => v * (1 - F[i])),
      addressableValue: addrByCap.get(k)!, establishments: s.establishments,
    };
  });

  return { years, demand, flows, leaves: leafResults, capabilities: capResults, totals, process, bom };
}

/* ------------------------------------------------------------------ */
/* 7.5 機会スコア                                                      */
/* ------------------------------------------------------------------ */

export interface OpportunityScore {
  capability_id: string;
  /** 0〜100 */
  score: number;
  parts: { gap_value: number; growth: number; cluster: number; confidence: number };
  gapValueTotal: number;
  gapHoursPeak: number;
  /** H の年平均成長率(需要が出た最初の年から最後の年まで) */
  growthRate: number;
  establishments: number;
}

/** 年平均成長率。値が正の最初の年と最後の年の間で計算する。期間が取れなければ 0 */
export function cagr(series: number[]): number {
  let first = -1;
  let last = -1;
  for (let i = 0; i < series.length; i++) {
    if (series[i] > 0) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0 || last === first) return 0;
  return Math.pow(series[last] / series[first], 1 / (last - first)) - 1;
}

export function opportunityScores(result: EngineResult, theme: ThemeData, scoring: Scoring = DEFAULT_SCORING): OpportunityScore[] {
  const cs = scoring.confidence_scores as Record<Confidence, number>;
  const N = result.years.length;
  // 前提の確度:流れごとに「数量計画・部品(単価と構成)・工程時間」の確度を平均し、獲得可能額で加重する
  const planConf = new Map<string, number>();
  const tmp = new Map<string, number[]>();
  for (const r of theme.demand_plans) tmp.set(key(r.actor_id, r.product_id), [...(tmp.get(key(r.actor_id, r.product_id)) ?? []), cs[r.confidence] ?? 0]);
  for (const [k, v] of tmp) planConf.set(k, v.reduce((s, x) => s + x, 0) / v.length);
  const compConf = new Map(theme.components.map((c) => [c.id, cs[c.confidence] ?? 0]));
  const num = new Map<string, number>();
  const den = new Map<string, number>();
  for (const f of result.flows) {
    const addr = f.value.reduce((s, v) => s + v, 0) * (1 - f.captiveShare);
    if (addr <= 0) continue;
    for (const pr of result.process.get(f.component_id) ?? []) {
      const w = addr * pr.weight;
      const c = ((planConf.get(key(f.actor_id, f.product_id)) ?? 0) + (compConf.get(f.component_id) ?? 0) + (cs[pr.confidence] ?? 0)) / 3;
      num.set(pr.capability_id, (num.get(pr.capability_id) ?? 0) + w * c);
      den.set(pr.capability_id, (den.get(pr.capability_id) ?? 0) + w);
    }
  }

  const gapTotals = result.capabilities.map((c) => c.gapValue.reduce((s, v) => s + v, 0));
  const maxGap = Math.max(0, ...gapTotals);
  const maxEst = Math.max(0, ...result.capabilities.map((c) => c.establishments));
  const w = scoring.weights;
  return result.capabilities
    .map((c, i) => {
      const growthRate = cagr(c.requiredHours);
      const parts = {
        gap_value: maxGap > 0 ? gapTotals[i] / maxGap : 0,
        growth: Math.min(1, Math.max(0, growthRate / scoring.growth_cap)),
        cluster: maxEst > 0 ? c.establishments / maxEst : 0,
        confidence: den.get(c.capability_id) ? num.get(c.capability_id)! / den.get(c.capability_id)! : 0,
      };
      const score = 100 * (w.gap_value * parts.gap_value + w.growth * parts.growth + w.cluster * parts.cluster + w.confidence * parts.confidence);
      return {
        capability_id: c.capability_id, score, parts, gapValueTotal: gapTotals[i],
        gapHoursPeak: N ? Math.max(...c.gapHours) : 0, growthRate, establishments: c.establishments,
      };
    })
    .sort((a, b) => b.score - a.score);
}

/* ------------------------------------------------------------------ */
/* 7.6 供給地域への配分(サンキー図)                                  */
/* ------------------------------------------------------------------ */

export interface SankeyData {
  nodes: { name: string; layer: number }[];
  links: { source: string; target: string; value: number }[];
}

/**
 * 需要家 → 製品 → 部品群 → 能力カテゴリ → 供給地域。
 * mode = "value" は金額、"hours" は必要工程時間(数量表示。部品の個数は単位が混ざるため工程時間で表す)。
 * 市内分は 獲得可能分 × w[c,k] × F[k,t]。残りは sourcing_tiers の市内以外の比率で按分する。
 * 内製・系列で確保される分は供給地域の段で「内製・系列」に流す。
 */
export function buildSankey(
  result: EngineResult,
  theme: ThemeData,
  yearIndex: number,
  mode: "value" | "hours",
  names: { capability: (id: string) => string; local?: string },
): SankeyData {
  /** 供給地域の段で、対象地域の中を表す名前(「市内」「区内」) */
  const local = names.local ?? "市内";
  const links = new Map<string, number>();
  const nodes = new Map<string, number>();
  const add = (s: string, sl: number, t: string, tl: number, v: number) => {
    if (!(v > 0)) return;
    nodes.set(s, sl);
    nodes.set(t, tl);
    links.set(key(s, t), (links.get(key(s, t)) ?? 0) + v);
  };
  const actor = new Map(theme.actors.map((a) => [a.id, a.name]));
  const product = new Map(theme.products.map((p) => [p.id, p.name]));
  const leaf = new Map(result.leaves.map((l) => [l.component_id, l]));
  const F = new Map(result.capabilities.map((c) => [c.capability_id, c.fulfillment[yearIndex]]));
  const tiers = new Map<string, { tier: Tier; share: number }[]>();
  for (const r of theme.sourcing_tiers) if (r.tier !== "市内" && r.share > 0) tiers.set(r.component_id, [...(tiers.get(r.component_id) ?? []), { tier: r.tier, share: r.share }]);

  for (const f of result.flows) {
    const l = leaf.get(f.component_id)!;
    const procs = result.process.get(f.component_id) ?? [];
    const hoursPer = procs.reduce((s, x) => s + x.hours, 0);
    const total = mode === "value" ? f.value[yearIndex] : f.qty[yearIndex] * hoursPer;
    if (!(total > 0)) continue;
    const a = actor.get(f.actor_id)!;
    const p = product.get(f.product_id)!;
    add(a, 0, p, 1, total);
    add(p, 1, l.group_name, 2, total);
    const split = procs.length ? procs.map((x) => ({ id: x.capability_id, name: names.capability(x.capability_id), share: x.weight })) : [{ id: "", name: NO_PROCESS, share: 1 }];
    const outside = tiers.get(f.component_id) ?? [{ tier: "国内" as Tier, share: 1 }];
    const outsideSum = outside.reduce((s, x) => s + x.share, 0);
    for (const k of split) {
      const v = total * k.share;
      add(l.group_name, 2, k.name, 3, v);
      add(k.name, 3, CAPTIVE_NODE, 4, v * f.captiveShare);
      const addr = v * (1 - f.captiveShare);
      const fk = k.id ? F.get(k.id) ?? 0 : 0;
      add(k.name, 3, local, 4, addr * fk);
      for (const o of outside) add(k.name, 3, o.tier, 4, (addr * (1 - fk) * o.share) / outsideSum);
    }
  }
  return {
    nodes: [...nodes].map(([name, layer]) => ({ name, layer })),
    links: [...links].map(([k, value]) => {
      const [source, target] = k.split("|");
      return { source, target, value };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* 4.3 階層ツリー                                                      */
/* ------------------------------------------------------------------ */

export interface TreeNode {
  id: string;
  name: string;
  kind: "product" | "subsystem" | "component" | "process";
  /** 年次の数量(process は工程時間) */
  qty: number[];
  value: number[];
  unit: string;
  children: TreeNode[];
}

/** 製品 → サブシステム → 部品 → 工程(能力カテゴリ) */
export function buildTree(result: EngineResult, theme: ThemeData, names: { capability: (id: string) => string }): TreeNode[] {
  const N = result.years.length;
  const children = new Map<string, ThemeData["components"]>();
  for (const c of theme.components) if (c.parent_id) children.set(c.parent_id, [...(children.get(c.parent_id) ?? []), c]);
  const price = new Map(result.leaves.map((l) => [l.component_id, l.price]));
  const out: TreeNode[] = [];
  for (const p of theme.products) {
    const units = zeros(N);
    for (const d of result.demand) if (d.product_id === p.id) for (let i = 0; i < N; i++) units[i] += d.units[i];
    const q = result.bom.get(p.id);
    if (!q) continue;
    const node = (c: ThemeData["components"][number], kindDepth: number): TreeNode => {
      const per = q.get(c.id) ?? 0;
      const kids = (children.get(c.id) ?? []).filter((ch) => q.has(ch.id)).map((ch) => node(ch, kindDepth + 1));
      const qty = units.map((u) => u * per);
      if (!kids.length) {
        const pr = price.get(c.id) ?? zeros(N);
        const value = qty.map((x, i) => x * pr[i]);
        const procs = (result.process.get(c.id) ?? []).map<TreeNode>((x) => ({
          id: `${p.id}/${c.id}/${x.capability_id}`, name: names.capability(x.capability_id), kind: "process",
          qty: qty.map((n) => n * x.hours), value: value.map((v) => v * x.weight), unit: "時間", children: [],
        }));
        return { id: `${p.id}/${c.id}`, name: c.name, kind: "component", qty, value, unit: "個", children: procs };
      }
      const value = zeros(N);
      for (const k of kids) for (let i = 0; i < N; i++) value[i] += k.value[i];
      return { id: `${p.id}/${c.id}`, name: c.name, kind: kindDepth === 0 ? "subsystem" : "component", qty, value, unit: "式", children: kids };
    };
    const tops = theme.bom.filter((b) => b.product_id === p.id).map((b) => theme.components.find((c) => c.id === b.component_id)!);
    const seen = new Set<string>();
    const kids = tops.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).map((c) => node(c, 0));
    const value = zeros(N);
    for (const k of kids) for (let i = 0; i < N; i++) value[i] += k.value[i];
    out.push({ id: p.id, name: p.name, kind: "product", qty: units, value, unit: p.unit, children: kids });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 7.7 特化係数                                                        */
/* ------------------------------------------------------------------ */

/**
 * LQ[j] = (市内の産業jの従業者数 / 市内の製造業従業者数) / (全国の産業jの従業者数 / 全国の製造業従業者数)
 * 分母が 0 または不明なら null。
 */
export function locationQuotient(cityIndustry: number | null, cityManufacturing: number | null, nationalIndustry: number | null, nationalManufacturing: number | null): number | null {
  if (cityIndustry == null || !cityManufacturing || !nationalIndustry || !nationalManufacturing) return null;
  return cityIndustry / cityManufacturing / (nationalIndustry / nationalManufacturing);
}
