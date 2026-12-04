import {
  PilotData, Reference, RegionIndex, SupplyData, ThemeData, ThemeIndex, TownCollection, ZoneCollection, EMPLOYEE_BAND_MID,
  type Capability, type Certification, type Establishment, type EstablishmentCapability, type RegionInfo, type Source,
} from "@kid/schema";

export interface EstablishmentView extends Establishment {
  caps: EstablishmentCapability[];
  certs: Certification[];
  subsidies: number;
  patents: number;
  employeesEst: number;
}

/** 画面が使うデータ。表示中の対象地域の供給側と、地域共通のテーマ・実証を合わせたもの */
export interface AppData {
  /** 表示中の対象地域 */
  region: RegionInfo;
  /** 対象地域の一覧(タブの並び順) */
  regions: RegionIndex;
  reference: Reference;
  supply: SupplyData;
  towns: TownCollection;
  zones: ZoneCollection;
  pilots: PilotData;
  themeIndex: ThemeIndex;
  themes: Record<string, ThemeData>;
  sources: Map<string, Source>;
  capabilities: Map<string, Capability>;
  establishments: EstablishmentView[];
}

const base = import.meta.env.BASE_URL + "data/";
async function get<T>(file: string, schema: { parse: (x: unknown) => T }): Promise<T> {
  const res = await fetch(base + file);
  if (!res.ok) throw new Error(`${file} を読み込めません(${res.status})`);
  return schema.parse(await res.json());
}

interface Shared { regions: RegionIndex; pilots: PilotData; themeIndex: ThemeIndex; themes: Record<string, ThemeData> }
let shared: Promise<Shared> | undefined;
/** 地域共通のデータ(対象地域の一覧、テーマ、実証)。1回だけ読む */
function loadShared(): Promise<Shared> {
  shared ??= (async () => {
    const [regions, pilots, themeIndex] = await Promise.all([get("regions.json", RegionIndex), get("pilots.json", PilotData), get("themes/index.json", ThemeIndex)]);
    const themes: Record<string, ThemeData> = {};
    await Promise.all(themeIndex.map(async (t) => { themes[t.id] = await get(t.file, ThemeData); }));
    return { regions, pilots, themeIndex, themes };
  })();
  return shared;
}

const cache = new Map<string, Promise<AppData>>();
/** 対象地域のデータを読む。regionId が一覧に無ければ先頭の地域。読んだ地域は保持し、切り替え時に読み直さない */
export async function loadData(regionId?: string | null): Promise<AppData> {
  const sh = await loadShared();
  const region = sh.regions.find((r) => r.id === regionId) ?? sh.regions[0];
  if (!cache.has(region.id)) cache.set(region.id, loadRegion(sh, region));
  try { return await cache.get(region.id)!; } catch (e) { cache.delete(region.id); throw e; }
}

async function loadRegion(sh: Shared, region: RegionInfo): Promise<AppData> {
  const dir = region.id + "/";
  const [reference, supply, towns, zones] = await Promise.all([
    get(dir + "reference.json", Reference), get(dir + "supply.json", SupplyData), get(dir + "towns.geojson", TownCollection), get(dir + "zones.geojson", ZoneCollection),
  ]);

  const capsOf = new Map<string, EstablishmentCapability[]>();
  for (const c of supply.establishment_capabilities) capsOf.set(c.establishment_id, [...(capsOf.get(c.establishment_id) ?? []), c]);
  const certsOf = new Map<string, Certification[]>();
  for (const c of supply.certifications) certsOf.set(c.establishment_id, [...(certsOf.get(c.establishment_id) ?? []), c]);
  const acts = new Map<string, { s: number; p: number }>();
  for (const a of supply.corporate_activities) {
    const x = acts.get(a.corporate_number) ?? { s: 0, p: 0 };
    if (a.type === "補助金") x.s += a.count ?? 1;
    if (a.type === "特許") x.p += a.count ?? 1;
    acts.set(a.corporate_number, x);
  }
  const establishments: EstablishmentView[] = supply.establishments.map((e) => ({
    ...e,
    caps: capsOf.get(e.id) ?? [],
    certs: certsOf.get(e.id) ?? [],
    subsidies: (e.corporate_number && acts.get(e.corporate_number)?.s) || 0,
    patents: (e.corporate_number && acts.get(e.corporate_number)?.p) || 0,
    employeesEst: e.employees ?? EMPLOYEE_BAND_MID[e.employee_band],
  }));
  return {
    region, regions: sh.regions, reference, supply, towns, zones, pilots: sh.pilots, themeIndex: sh.themeIndex, themes: sh.themes, establishments,
    sources: new Map(reference.sources.map((s) => [s.id, s])),
    capabilities: new Map(reference.capabilities.map((c) => [c.id, c])),
  };
}

/** 色覚多様性に配慮した配色(Okabe–Ito)。色と形の組で能力カテゴリを区別する */
export const PALETTE = ["#E69F00", "#56B4E9", "#009E73", "#0072B2", "#D55E00", "#CC79A7", "#222222"];
export const SHAPES = ["circle", "square", "triangle", "diamond", "invtriangle", "pentagon", "cross"] as const;
export type Shape = (typeof SHAPES)[number];
export function capStyle(index: number): { color: string; shape: Shape } {
  return { color: PALETTE[index % 7], shape: SHAPES[(index % 7 + Math.floor(index / 7) * 3) % 7] };
}
