import type { Scenario } from "@kid/schema";
import { create } from "zustand";
import { loadData, type AppData } from "./data";

/** 画面上のシナリオ。基準数量の編集分(plan_overrides)を持つ */
export interface ScenarioState extends Scenario {
  /** "需要家|製品|年" → 数量。基準シナリオの数量を上書きする */
  plan_overrides: Record<string, number>;
  builtin: boolean;
}

export interface MapFilter {
  caps: string[];
  bands: string[];
  cert: string;
  subsidy: boolean;
  patent: boolean;
  /** true で、公開データからの推定で載せた事業所を隠す。古い共有URLには無いので省略可 */
  noInferred?: boolean;
}
export const EMPTY_MAP_FILTER: MapFilter = { caps: [], bands: [], cert: "", subsidy: false, patent: false };

export interface AppState {
  data: AppData | null;
  error: string | null;
  /** 対象地域の切り替えで読み込み中の地域id */
  loadingRegion: string | null;
  themeId: string;
  /** テーマごとのシナリオ一覧 */
  scenarios: Record<string, ScenarioState[]>;
  activeId: Record<string, string>;
  /** 地域フィルタ。空なら全区 */
  wards: string[];
  mode: "value" | "qty";
  year: number;
  /** 新規需要に向けられる割合 u */
  u: number;
  /** 従業者1人あたりの年間工程時間 g。null なら能力カテゴリごとの既定値 */
  g: number | null;
  mapFilter: MapFilter;
  selectedEstablishment: string | null;
  init: (data: AppData, shared: SharedState | null) => void;
  set: (p: Partial<AppState>) => void;
  setTheme: (id: string) => void;
  /** 対象地域を切り替える。テーマとシナリオは引き継ぎ、地域に依存する絞り込み(区、選択中の事業所、認証)は外す */
  setRegion: (id: string) => Promise<void>;
  updateScenario: (patch: (s: ScenarioState) => ScenarioState) => void;
  duplicateScenario: () => void;
  renameScenario: (name: string) => void;
  deleteScenario: () => void;
  resetScenario: () => void;
}

/** URL に載せる状態 */
export interface SharedState {
  /** 対象地域のid。v0.1 のURLには無く、その場合は先頭の地域(川崎市) */
  r?: string;
  t: string;
  a: string;
  sc: ScenarioState[];
  w: string[];
  m: "value" | "qty";
  y: number;
  u: number;
  g: number | null;
  f: MapFilter;
}

const builtins = (data: AppData, themeId: string): ScenarioState[] =>
  data.themes[themeId].scenarios.map((s) => ({ ...structuredClone(s), plan_overrides: {}, builtin: true }));

export const useStore = create<AppState>((set, get) => ({
  data: null, error: null, loadingRegion: null, themeId: "", scenarios: {}, activeId: {}, wards: [], mode: "value", year: 2030,
  u: 0.1, g: null, mapFilter: EMPTY_MAP_FILTER, selectedEstablishment: null,

  init: (data, shared) => {
    const ids = data.themeIndex.map((t) => t.id);
    const themeId = shared && ids.includes(shared.t) ? shared.t : ids[0];
    const scenarios: Record<string, ScenarioState[]> = {};
    const activeId: Record<string, string> = {};
    for (const id of ids) { scenarios[id] = builtins(data, id); activeId[id] = scenarios[id][0].id; }
    if (shared && themeId === shared.t) {
      // 共有された側の変更(編集した既定シナリオ、追加したシナリオ)を重ねる
      for (const s of shared.sc) {
        const i = scenarios[themeId].findIndex((x) => x.id === s.id);
        if (i >= 0) scenarios[themeId][i] = s; else scenarios[themeId].push(s);
      }
      if (scenarios[themeId].some((s) => s.id === shared.a)) activeId[themeId] = shared.a;
    }
    const period = data.themes[themeId].period;
    const clampYear = (y: number) => Math.min(period.end, Math.max(period.start, y));
    set({
      data, themeId, scenarios, activeId,
      wards: (shared?.w ?? []).filter((w) => (data.region.wards as string[]).includes(w)), mode: shared?.m ?? "value", year: clampYear(shared?.y ?? 2030),
      u: shared?.u ?? data.reference.defaults.new_demand_share, g: shared?.g ?? null,
      mapFilter: shared?.f ?? EMPTY_MAP_FILTER,
    });
  },
  set: (p) => set(p),
  setTheme: (id) => {
    const { data, year } = get();
    if (!data?.themes[id]) return;
    const p = data.themes[id].period;
    set({ themeId: id, year: Math.min(p.end, Math.max(p.start, year)) });
  },
  setRegion: async (id) => {
    const cur = get();
    if (!cur.data || cur.data.region.id === id || cur.loadingRegion) return;
    set({ loadingRegion: id });
    try {
      const data = await loadData(id);
      set({ data, loadingRegion: null, error: null, wards: [], selectedEstablishment: null, mapFilter: { ...get().mapFilter, cert: "" } });
    } catch (e: any) {
      set({ loadingRegion: null, error: String(e?.message ?? e) });
    }
  },
  updateScenario: (patch) => {
    const { themeId, scenarios, activeId } = get();
    set({ scenarios: { ...scenarios, [themeId]: scenarios[themeId].map((s) => (s.id === activeId[themeId] ? patch(s) : s)) } });
  },
  duplicateScenario: () => {
    const { themeId, scenarios, activeId } = get();
    const cur = scenarios[themeId].find((s) => s.id === activeId[themeId])!;
    const id = `user-${Date.now().toString(36)}`;
    const copy: ScenarioState = { ...structuredClone(cur), id, name: `${cur.name} のコピー`, builtin: false };
    set({ scenarios: { ...scenarios, [themeId]: [...scenarios[themeId], copy] }, activeId: { ...activeId, [themeId]: id } });
  },
  renameScenario: (name) => get().updateScenario((s) => ({ ...s, name })),
  deleteScenario: () => {
    const { themeId, scenarios, activeId } = get();
    const cur = scenarios[themeId].find((s) => s.id === activeId[themeId])!;
    if (cur.builtin) return;
    const rest = scenarios[themeId].filter((s) => s.id !== cur.id);
    set({ scenarios: { ...scenarios, [themeId]: rest }, activeId: { ...activeId, [themeId]: rest[0].id } });
  },
  resetScenario: () => {
    const { data, themeId, activeId } = get();
    const orig = data!.themes[themeId].scenarios.find((s) => s.id === activeId[themeId]);
    if (orig) get().updateScenario(() => ({ ...structuredClone(orig), plan_overrides: {}, builtin: true }));
  },
}));

/* ---------- URL への直列化 ---------- */

const enc = (o: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const dec = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
};

const isDefault = (s: ScenarioState, data: AppData, themeId: string) => {
  const orig = data.themes[themeId].scenarios.find((o) => o.id === s.id);
  if (!orig) return false;
  const { plan_overrides, builtin, ...rest } = s;
  return Object.keys(plan_overrides).length === 0 && JSON.stringify(rest) === JSON.stringify(orig);
};

export function toShared(s: AppState): SharedState {
  return {
    r: s.data!.region.id, t: s.themeId, a: s.activeId[s.themeId],
    // 既定のままのシナリオは載せず、変更・追加した分だけ載せる
    sc: s.scenarios[s.themeId].filter((x) => !isDefault(x, s.data!, s.themeId)),
    w: s.wards, m: s.mode, y: s.year, u: s.u, g: s.g, f: s.mapFilter,
  };
}

/** 最初に開く対象地域。共有URL(st)の r、無ければ ?region=、どちらも無ければ null(先頭の地域) */
export function initialRegionId(shared: SharedState | null): string | null {
  return shared?.r ?? new URLSearchParams(window.location.search).get("region");
}

export function readSharedFromUrl(): SharedState | null {
  const st = new URLSearchParams(window.location.search).get("st");
  if (!st) return null;
  try {
    const v = dec(st);
    if (typeof v?.t !== "string" || !Array.isArray(v.sc)) return null;
    return v as SharedState;
  } catch {
    return null;
  }
}

/** 状態が変わるたびにクエリ文字列を書き換える(履歴は増やさない) */
export function startUrlSync() {
  let timer: number | undefined;
  return useStore.subscribe((s) => {
    if (!s.data) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.set("st", enc(toShared(useStore.getState())));
      url.searchParams.delete("region"); // 地域は st に入れる。?region= は最初に開く地域を指定するためだけの入口
      window.history.replaceState(null, "", url.toString());
    }, 150);
  });
}
