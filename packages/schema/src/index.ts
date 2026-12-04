import { z } from "zod";

/* ---------- 6.1 全レコード共通 ---------- */
export const Confidence = z.enum(["official", "reported", "estimated", "sample"]);
export type Confidence = z.infer<typeof Confidence>;

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  official: "公表計画",
  reported: "報道",
  estimated: "推定",
  sample: "サンプル値",
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const Provenance = z.object({
  source_id: z.string().min(1),
  retrieved_at: isoDate,
  is_synthetic: z.boolean(),
  confidence: Confidence,
});
export type Provenance = z.infer<typeof Provenance>;

/** 合成データは必ず confidence = sample にする */
const SYNTHETIC_RULE = { message: "is_synthetic=true のレコードは confidence=sample でなければならない" };
const syntheticOk = (r: { is_synthetic: boolean; confidence: Confidence }) => !r.is_synthetic || r.confidence === "sample";

const rec = <S extends z.ZodRawShape>(shape: S) =>
  z.object({ ...Provenance.shape, ...shape }).refine((r) => syntheticOk(r as unknown as Provenance), SYNTHETIC_RULE);

/* ---------- 6.4 参照 ---------- */
export const Source = z.object({
  id: z.string().min(1),
  title: z.string(),
  publisher: z.string(),
  url: z.string().nullable(),
  license: z.string(),
  coverage_note: z.string(),
  retrieved_at: isoDate.nullable(),
  is_synthetic: z.boolean(),
  status: z.enum(["取得済", "データ未取得", "サンプル", "手入力"]),
});
export type Source = z.infer<typeof Source>;

export const Capability = z.object({
  id: z.string().min(1),
  name: z.string(),
  jsic_codes: z.array(z.string()),
  hours_per_employee_year: z.number().positive(),
  note: z.string().optional(),
});
export type Capability = z.infer<typeof Capability>;

/* ---------- 6.2 供給側 ---------- */
/** 地域フィルタの単位。川崎市は7区、大田区は区全体で1つ */
export const Ward = z.enum(["川崎区", "幸区", "中原区", "高津区", "宮前区", "多摩区", "麻生区", "大田区"]);
export const EmployeeBand = z.enum(["1-4", "5-9", "10-29", "30-99", "100-299", "300+", "不明"]);
export type EmployeeBand = z.infer<typeof EmployeeBand>;
/** 規模区分の中央値(7.4節の E[e])。300+ と不明は代表値 */
export const EMPLOYEE_BAND_MID: Record<EmployeeBand, number> = {
  "1-4": 2.5, "5-9": 7, "10-29": 19.5, "30-99": 64.5, "100-299": 199.5, "300+": 500, "不明": 0,
};

export const Establishment = rec({
  id: z.string().min(1),
  corporate_number: z.string().regex(/^\d{13}$/).nullable(),
  name: z.string().min(1),
  address: z.string(),
  ward: Ward,
  lat: z.number().min(35.4).max(35.7),
  lon: z.number().min(139.4).max(139.85),
  geocode_level: z.enum(["番地", "街区", "町丁", "区"]),
  jsic_code: z.string().nullable(),
  employee_band: EmployeeBand,
  /** 従業者数の実数が分かる場合(PRTRなど)。無ければ規模区分の中央値を使う */
  employees: z.number().nonnegative().nullable(),
  /** employees の出どころ(例:PRTR届出の事業所従業員数、厚生年金の被保険者数) */
  employees_basis: z.string().nullable().optional(),
  is_hq: z.boolean(),
  /** 製造業であること自体が推定の場合だけ入る(業種不明の法人を認定・特許から推定。docs/decisions.md 判断49) */
  industry_evidence: z.literal("公開データからの推定").optional(),
  /** 推定の根拠(該当したルールの説明) */
  inference_note: z.string().optional(),
});
export type Establishment = z.infer<typeof Establishment>;

export const Evidence = z.enum(["調査", "名簿", "自社Web", "産業分類からの推定", "公開データからの推定"]);
/** 製造業であること自体を推定で載せている事業所か */
export const isInferred = (e: { industry_evidence?: string }) => e.industry_evidence === "公開データからの推定";
export const EstablishmentCapability = rec({
  establishment_id: z.string(),
  capability_id: z.string(),
  evidence: Evidence,
  equipment: z.string().nullable(),
  capacity_hours_per_year: z.number().nonnegative().nullable(),
});
export type EstablishmentCapability = z.infer<typeof EstablishmentCapability>;

export const Certification = rec({
  establishment_id: z.string(),
  standard: z.string(),
  scope: z.string(),
});
export type Certification = z.infer<typeof Certification>;

export const CorporateActivity = rec({
  corporate_number: z.string(),
  type: z.enum(["補助金", "特許", "調達", "表彰", "認定"]),
  title: z.string(),
  /** 1レコードが複数件をまとめている場合の件数(特許は法人・出願年ごとに集約)。省略時は1 */
  count: z.number().int().positive().optional(),
  date: isoDate.nullable(),
  amount: z.number().nullable(),
});
export type CorporateActivity = z.infer<typeof CorporateActivity>;

export const Facility = rec({
  id: z.string(),
  name: z.string(),
  category: z.enum(["研究開発", "支援", "港湾", "IC", "空港", "貨物駅", "教育", "需要地"]),
  lat: z.number(),
  lon: z.number(),
  description: z.string(),
});
export type Facility = z.infer<typeof Facility>;

export const AreaStat = rec({
  area_code: z.string(),
  area_name: z.string(),
  /** 「市」は対象地域全体を指す(大田区では区全体) */
  area_level: z.enum(["町丁", "区", "市", "全国"]),
  year: z.number().int(),
  jsic_code: z.string(),
  establishments: z.number().nullable(),
  employees: z.number().nullable(),
  /** 製造品出荷額等(円) */
  shipments_jpy: z.number().nullable(),
  /** 付加価値額(円)。負の値もある。都道府県・政令指定都市の単位でしか公表されない */
  value_added_jpy: z.number().nullable(),
  /** 粗付加価値額(円)。市区町村別の表にあるのはこちら。付加価値額とは定義が違うので混ぜない */
  gross_value_added_jpy: z.number().nullable().optional(),
  /** 秘匿(統計表で「X」)のため null にした項目の名前。公表されていないだけの null と区別する */
  suppressed: z.array(z.enum(["shipments_jpy", "value_added_jpy", "gross_value_added_jpy", "establishments", "employees"])).optional(),
});
export type AreaStat = z.infer<typeof AreaStat>;
/** 産業中分類別の製造品出荷額等・付加価値額(経済構造実態調査 製造業事業所調査)の行のソースID。経済センサスの行とは調査も年も違うので、分けて使う */
export const MFG_OUTPUT_SOURCE = "estat_kkj_2025_mfg";
/** 製造業の産業中分類(日本標準産業分類 09〜32)の名称 */
export const JSIC_MFG_NAMES: Record<string, string> = {
  "09": "食料品製造業", "10": "飲料・たばこ・飼料製造業", "11": "繊維工業", "12": "木材・木製品製造業(家具を除く)", "13": "家具・装備品製造業",
  "14": "パルプ・紙・紙加工品製造業", "15": "印刷・同関連業", "16": "化学工業", "17": "石油製品・石炭製品製造業", "18": "プラスチック製品製造業(別掲を除く)",
  "19": "ゴム製品製造業", "20": "なめし革・同製品・毛皮製造業", "21": "窯業・土石製品製造業", "22": "鉄鋼業", "23": "非鉄金属製造業", "24": "金属製品製造業",
  "25": "はん用機械器具製造業", "26": "生産用機械器具製造業", "27": "業務用機械器具製造業", "28": "電子部品・デバイス・電子回路製造業", "29": "電気機械器具製造業",
  "30": "情報通信機械器具製造業", "31": "輸送用機械器具製造業", "32": "その他の製造業",
};
/** 事業所数・従業者数の統計(経済センサス)の行だけを返す */
export const censusStats = <T extends { source_id: string }>(rows: T[]): T[] => rows.filter((r) => r.source_id !== MFG_OUTPUT_SOURCE);

export const ZoneProps = rec({
  id: z.string(),
  category: z.enum(["用途地域", "工業用地", "土地利用転換"]),
  name: z.string(),
  attributes: z.record(z.union([z.string(), z.number(), z.null()])),
});
const Geometry = z.object({ type: z.string(), coordinates: z.any() });
export const ZoneCollection = z.object({
  type: z.literal("FeatureCollection"),
  features: z.array(z.object({ type: z.literal("Feature"), properties: ZoneProps, geometry: Geometry })),
});
export type ZoneCollection = z.infer<typeof ZoneCollection>;

/** 町丁の境界(階級区分図用)。形状は実データ、統計値は area_stats と結合する */
export const TownCollection = z.object({
  type: z.literal("FeatureCollection"),
  features: z.array(
    z.object({
      type: z.literal("Feature"),
      properties: z.object({ area_code: z.string(), name: z.string(), ward: Ward, source_id: z.string() }),
      geometry: Geometry,
    }),
  ),
});
export type TownCollection = z.infer<typeof TownCollection>;

export const SupplyData = z.object({
  establishments: z.array(Establishment),
  establishment_capabilities: z.array(EstablishmentCapability),
  certifications: z.array(Certification),
  corporate_activities: z.array(CorporateActivity),
  facilities: z.array(Facility),
  area_stats: z.array(AreaStat),
});
export type SupplyData = z.infer<typeof SupplyData>;

/* ---------- 6.3 需要側 ---------- */
export const Theme = z.object({ id: z.string(), name: z.string(), unit_label: z.string(), description: z.string().optional() });
export type Theme = z.infer<typeof Theme>;

/** 需要側の前提には出典の説明と URL を個別に持たせる(4.2節) */
const AssumptionShape = { ...Provenance.shape, source_note: z.string().optional(), source_url: z.string().nullable().optional() };
const assumption = <S extends z.ZodRawShape>(shape: S) =>
  z.object({ ...AssumptionShape, ...shape }).refine((r) => syntheticOk(r as unknown as Provenance), SYNTHETIC_RULE);

export const DemandActor = assumption({
  id: z.string(), theme_id: z.string(), name: z.string(), type: z.string(), location: z.string(),
  lat: z.number().nullable().optional(), lon: z.number().nullable().optional(),
});
export type DemandActor = z.infer<typeof DemandActor>;

export const Product = assumption({
  id: z.string(), theme_id: z.string(), name: z.string(), unit: z.string(),
  replacement_cycle_years: z.number().positive().nullable(),
});
export type Product = z.infer<typeof Product>;

export const DemandPlan = assumption({
  actor_id: z.string(), product_id: z.string(), year: z.number().int(), units: z.number().nonnegative(),
});
export type DemandPlan = z.infer<typeof DemandPlan>;

export const Component = assumption({
  id: z.string(),
  parent_id: z.string().nullable(),
  name: z.string(),
  /** 親1単位あたりの数量。階層をたどって掛け合わせる(7.2節)。既定 1 */
  qty_per_parent: z.number().positive().default(1),
  unit_price_jpy: z.number().nonnegative().nullable(),
  learning_rate: z.number().min(0).max(0.99).nullable(),
});
export type Component = z.infer<typeof Component>;

export const Bom = assumption({ product_id: z.string(), component_id: z.string(), qty_per_unit: z.number().positive() });
export type Bom = z.infer<typeof Bom>;

export const ProcessRequirement = assumption({
  component_id: z.string(), capability_id: z.string(), hours_per_unit: z.number().nonnegative(),
});
export type ProcessRequirement = z.infer<typeof ProcessRequirement>;

export const CaptiveShare = assumption({ actor_id: z.string(), component_id: z.string(), share: z.number().min(0).max(1) });
export type CaptiveShare = z.infer<typeof CaptiveShare>;

export const Tier = z.enum(["市内", "周辺圏", "国内", "海外"]);
export type Tier = z.infer<typeof Tier>;
export const SourcingTier = assumption({ component_id: z.string(), tier: Tier, share: z.number().min(0).max(1) });
export type SourcingTier = z.infer<typeof SourcingTier>;

export const Scenario = z.object({
  id: z.string(),
  name: z.string(),
  /** 需要家ごとの数量倍率 m[a](0〜3)。未指定は 1 */
  actor_multipliers: z.record(z.number().min(0).max(3)),
  /** 立ち上がり年のずれ d[a](−3〜+5)。未指定は 0 */
  ramp_shift_years: z.record(z.number().int().min(-3).max(5)),
  /** 製品ごとの更新サイクル L[p](年)。null は更新なし。未指定は製品の既定値 */
  cycle_overrides: z.record(z.number().positive().nullable()),
  /** 需要家ごとの内製比率(0〜1)。指定すると captive_shares を上書きする */
  captive_overrides: z.record(z.number().min(0).max(1)),
});
export type Scenario = z.infer<typeof Scenario>;

export const Pilot = rec({
  id: z.string(), theme_id: z.string(), actor_id: z.string().nullable(), actor_name: z.string(),
  title: z.string(), company: z.string(), site: z.string(),
  lat: z.number().nullable(), lon: z.number().nullable(),
  tech_area: z.string(), start: z.string().nullable(), end: z.string().nullable(),
  status: z.enum(["募集中", "実施中", "完了"]),
});
export type Pilot = z.infer<typeof Pilot>;

/** 課題カード(4.5節) */
export const Challenge = rec({
  id: z.string(), theme_id: z.string(), actor_name: z.string(), site: z.string(), challenge: z.string(),
  wanted_tech: z.string(), recruiting: z.enum(["募集中", "準備中", "終了"]),
});
export type Challenge = z.infer<typeof Challenge>;

export const FacilityHint = z.object({
  capability_id: z.string(), equipment_type: z.string(),
  /** 設備1台あたりの年間工程時間。概算規模 = 不足時間 / この値 */
  hours_per_unit_year: z.number().positive(),
});
export type FacilityHint = z.infer<typeof FacilityHint>;

export const ThemeData = z
  .object({
    theme: Theme,
    period: z.object({ start: z.number().int(), end: z.number().int() }),
    actors: z.array(DemandActor),
    products: z.array(Product),
    demand_plans: z.array(DemandPlan),
    components: z.array(Component),
    bom: z.array(Bom),
    process_requirements: z.array(ProcessRequirement),
    captive_shares: z.array(CaptiveShare),
    sourcing_tiers: z.array(SourcingTier),
    scenarios: z.array(Scenario).min(1),
    facility_hints: z.array(FacilityHint).default([]),
  })
  .superRefine((d, ctx) => {
    const ids = (xs: { id: string }[]) => new Set(xs.map((x) => x.id));
    const A = ids(d.actors), P = ids(d.products), C = ids(d.components);
    const bad = (m: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message: m });
    d.demand_plans.forEach((r) => { if (!A.has(r.actor_id) || !P.has(r.product_id)) bad(`demand_plans の参照先が無い: ${r.actor_id}/${r.product_id}`); });
    d.components.forEach((c) => { if (c.parent_id && !C.has(c.parent_id)) bad(`components.parent_id が無い: ${c.id}`); });
    d.bom.forEach((r) => { if (!P.has(r.product_id) || !C.has(r.component_id)) bad(`bom の参照先が無い: ${r.product_id}/${r.component_id}`); });
    d.process_requirements.forEach((r) => { if (!C.has(r.component_id)) bad(`process_requirements の部品が無い: ${r.component_id}`); });
    d.captive_shares.forEach((r) => { if (!A.has(r.actor_id) || !C.has(r.component_id)) bad(`captive_shares の参照先が無い`); });
    d.sourcing_tiers.forEach((r) => { if (!C.has(r.component_id)) bad(`sourcing_tiers の部品が無い: ${r.component_id}`); });
  });
export type ThemeData = z.infer<typeof ThemeData>;

export const ThemeIndex = z.array(z.object({ id: z.string(), name: z.string(), unit_label: z.string(), file: z.string() }));
export type ThemeIndex = z.infer<typeof ThemeIndex>;

/* ---------- 設定・メタ ---------- */
export const Scoring = z.object({
  weights: z.object({ gap_value: z.number(), growth: z.number(), cluster: z.number(), confidence: z.number() }),
  growth_cap: z.number().positive(),
  confidence_scores: z.record(Confidence, z.number()),
});
export type Scoring = z.infer<typeof Scoring>;

export const Reference = z.object({
  capabilities: z.array(Capability),
  sources: z.array(Source),
  scoring: Scoring,
  defaults: z.object({ hours_per_employee_year: z.number(), new_demand_share: z.number() }),
  /** レイヤーごとの取得状況。未取得なら画面に「データ未取得」と出す */
  layers: z.record(z.object({ status: z.enum(["実データ", "サンプル", "データ未取得"]), source_id: z.string().nullable(), note: z.string().optional() })),
  coverage: z.object({
    census_manufacturing_establishments: z.number().nullable(),
    listed_establishments: z.number(),
    rate: z.number().nullable(),
    note: z.string(),
  }),
  built_at: z.string(),
});
export type Reference = z.infer<typeof Reference>;

/** 対象地域の一覧(regions.json)。画面のタブはこの順に並ぶ */
export const RegionInfo = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  /** 「市内」「区内」。供給地域の段や表の見出しに使う */
  local_label: z.string(),
  wards: z.array(Ward).min(1),
  /** 地図の初期表示範囲 [[西, 南], [東, 北]] */
  bounds: z.tuple([z.tuple([z.number(), z.number()]), z.tuple([z.number(), z.number()])]),
  surrounding: z.string(),
});
export type RegionInfo = z.infer<typeof RegionInfo>;
export const RegionIndex = z.array(RegionInfo).min(1);
export type RegionIndex = z.infer<typeof RegionIndex>;

export const PilotData = z.object({ pilots: z.array(Pilot), challenges: z.array(Challenge) });
export type PilotData = z.infer<typeof PilotData>;
