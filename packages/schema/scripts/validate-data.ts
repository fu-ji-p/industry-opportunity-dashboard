/** パイプラインの出力(apps/web/public/data)を Zod スキーマで検証する。 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PilotData, Reference, SupplyData, ThemeData, ThemeIndex, TownCollection, ZoneCollection } from "../src/index";

const dataDir = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/web/public/data");
const load = (f: string) => JSON.parse(readFileSync(join(dataDir, f), "utf-8"));
let failed = false;
function check<T>(name: string, schema: { safeParse: (x: unknown) => any }, file: string): T | undefined {
  const r = schema.safeParse(load(file));
  if (r.success) { console.log(`OK   ${name} (${file})`); return r.data as T; }
  failed = true;
  console.error(`NG   ${name} (${file})`);
  for (const i of r.error.issues.slice(0, 10)) console.error(`     ${i.path.join(".")}: ${i.message}`);
}

const supply = check<any>("供給側", SupplyData, "supply.json");
check("ゾーン", ZoneCollection, "zones.geojson");
check("町丁境界", TownCollection, "towns.geojson");
const ref = check<any>("参照・設定", Reference, "reference.json");
check("実証", PilotData, "pilots.json");
const index = check<any[]>("テーマ一覧", ThemeIndex, "themes/index.json") ?? [];
const themes = index.map((t) => check<any>(`テーマ ${t.id}`, ThemeData, t.file));

if (supply && ref) {
  const sources = new Set(ref.sources.map((s: any) => s.id));
  const caps = new Set(ref.capabilities.map((c: any) => c.id));
  const ests = new Set(supply.establishments.map((e: any) => e.id));
  const problems: string[] = [];
  for (const [table, rows] of Object.entries(supply) as [string, any[]][]) for (const r of rows) if (!sources.has(r.source_id)) problems.push(`${table}: 未登録の source_id ${r.source_id}`);
  for (const r of supply.establishment_capabilities) {
    if (!caps.has(r.capability_id)) problems.push(`未定義の能力 ${r.capability_id}`);
    if (!ests.has(r.establishment_id)) problems.push(`事業所が無い ${r.establishment_id}`);
  }
  for (const t of themes) if (t) for (const p of t.process_requirements) if (!caps.has(p.capability_id)) problems.push(`テーマ ${t.theme.id}: 未定義の能力 ${p.capability_id}`);
  if (problems.length) { failed = true; console.error("NG   参照整合性\n     " + [...new Set(problems)].slice(0, 10).join("\n     ")); } else console.log("OK   参照整合性");

  const count = (rows: any[]) => `${rows.filter((r) => r.is_synthetic).length}/${rows.length}`;
  console.log("\n合成フラグの付いた件数 / 全件");
  for (const [table, rows] of Object.entries(supply) as [string, any[]][]) console.log(`  ${table}: ${count(rows)}`);
  for (const t of themes) if (t) {
    const leaves = t.components.filter((c: any) => !t.components.some((o: any) => o.parent_id === c.id));
    console.log(`  テーマ ${t.theme.id}: 需要家 ${t.actors.length} / 製品 ${t.products.length} / 末端部品 ${leaves.length} / 前提 ${count([...t.actors, ...t.products, ...t.demand_plans, ...t.components, ...t.bom, ...t.process_requirements, ...t.captive_shares, ...t.sourcing_tiers])}`);
  }
}
process.exit(failed ? 1 : 0);
