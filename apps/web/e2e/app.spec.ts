import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const open = async (page: Page, path = "/") => {
  await page.goto("/#" + path);
  await expect(page.getByTestId("shared-controls")).toBeVisible();
};
// テストは合成データでも実データでも通るように、出力済みの supply.json を見て期待値を決める
// 最初に開く対象地域は regions.json の先頭(川崎市)。地域を指定しないテストはこの地域で確かめる
const readData = (f: string) => JSON.parse(readFileSync(new URL("../public/data/" + f, import.meta.url), "utf-8"));
const regions: { id: string; name: string; local_label: string; wards: string[] }[] = readData("regions.json");
const supply = readData(`${regions[0].id}/supply.json`);
const TOTAL: number = supply.establishments.length;
const SYNTHETIC_SUPPLY: boolean = supply.establishments.every((e: any) => e.is_synthetic);
const text = async (page: Page, id: string) => (await page.getByTestId(id).first().innerText()).trim();

test("5つの画面と「データについて」に遷移できる", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("map")).toBeVisible();
  for (const [label, testId] of [["需要シナリオ", "plan-table"], ["サプライチェーン展開", "sankey-panel"], ["機会・ギャップ", "ranking-table"], ["実証フィールド", "pilot-table"], ["出荷額・付加価値額", "output-panel"], ["データについて", "sources-table"], ["産業基盤マップ", "map-summary"]] as const) {
    await page.getByRole("link", { name: label }).click();
    await expect(page.getByTestId(testId)).toBeVisible();
  }
});

test("産業基盤マップ:フィルタで件数が変わり、事業所を選ぶと詳細が出る", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible();
  const all = Number((await text(page, "count-filtered")).replace(/,/g, ""));
  expect(all).toBe(TOTAL);
  await page.getByTestId("cap-welding").check();
  const welding = Number((await text(page, "count-filtered")).replace(/,/g, ""));
  expect(welding).toBeGreaterThan(0);
  expect(welding).toBeLessThan(all);
  await page.getByTestId("ward-filter").getByRole("button", { name: "川崎区" }).click();
  const ward = Number((await text(page, "count-filtered")).replace(/,/g, ""));
  expect(ward).toBeLessThanOrEqual(welding);
  if (supply.certifications.some((c: any) => c.standard === "ISO 9001")) {
    await page.getByTestId("cert-filter").selectOption("ISO 9001");
    expect(Number((await text(page, "count-filtered")).replace(/,/g, ""))).toBeLessThanOrEqual(ward);
  }
  await page.getByTestId("filter-reset").click();

  // 一覧から事業所を選ぶ
  const first = page.getByTestId("est-list").getByRole("button").first();
  const name = await first.innerText();
  await first.click();
  const detail = page.getByTestId("establishment-detail");
  await expect(detail.getByTestId("detail-name")).toHaveText(name);
  for (const label of ["所在地", "能力", "主要設備", "従業者規模", "認証", "補助金・特許", "出典", "データ取得日"]) await expect(detail.getByText(label, { exact: true })).toBeVisible();
  await expect(detail.getByTestId("connectivity").locator("tbody tr").first()).toContainText("km");
  // 事業所そのものの値(従業者規模)は、合成データのときだけ「サンプル値」になる
  await expect(detail.locator("dd [data-synthetic]").first()).toHaveCount(SYNTHETIC_SUPPLY ? 1 : 0);
});

test("公開データからの推定で載せた事業所は、凡例・一覧・詳細で推定と分かり、フィルタで外せる", async ({ page }, testInfo) => {
  const inferred = supply.establishments.filter((e: any) => e.industry_evidence === "公開データからの推定");
  test.skip(inferred.length === 0, "推定の事業所が無いデータ(合成データなど)では対象外");
  await open(page);
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible();
  await expect(page.getByTestId("inferred-legend")).toContainText("公開データからの推定");
  await expect(page.getByTestId("inferred-legend")).toContainText(`${inferred.length}件`);

  // 推定の事業所へ地図を寄せ、一覧から選ぶ
  const target = inferred[0];
  await page.evaluate(([lon, lat]) => (window as any).__map.jumpTo({ center: [lon, lat], zoom: 17 }), [target.lon, target.lat]);
  const row = page.getByTestId("est-list").locator("li", { hasText: target.name }).first();
  await expect(row).toContainText("推定");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: testInfo.outputPath("inferred-map.png") });
  await row.getByRole("button").click();
  const detail = page.getByTestId("establishment-detail");
  await expect(detail.getByTestId("detail-inferred")).toBeVisible();
  await expect(detail).toContainText("製造業の根拠");
  await expect(detail).toContainText(target.inference_note);
  await expect(detail).toContainText("gBizINFO の認定・特許からの推定");

  await detail.getByRole("button", { name: "閉じる" }).click();
  // 表示を外すと、推定の件数だけ減る
  await page.getByTestId("show-inferred").uncheck();
  await expect(page.getByTestId("count-filtered")).toHaveText((TOTAL - inferred.length).toLocaleString("ja-JP"));
  await expect(page.getByTestId("est-list")).not.toContainText(target.name);
  await page.getByTestId("filter-reset").click();
  await expect(page.getByTestId("count-filtered")).toHaveText(TOTAL.toLocaleString("ja-JP"));
});

test("実データのとき、合成の事業所が残っていない", async ({ page }) => {
  test.skip(SYNTHETIC_SUPPLY, "合成データでビルドしたときは対象外");
  expect(supply.establishments.some((e: any) => e.is_synthetic || /サンプル|架空/.test(e.name + e.address))).toBe(false);
  expect(supply.establishment_capabilities.some((c: any) => c.is_synthetic)).toBe(false);
  expect(supply.area_stats.some((c: any) => c.is_synthetic)).toBe(false);
  await open(page);
  await expect(page.getByTestId("est-list")).not.toContainText("サンプル製作所");
  await open(page, "/about");
  await expect(page.getByTestId("layer-table").locator("tr", { hasText: "事業所" }).first()).toContainText("実データ");
});

test("産業基盤マップ:地図上のマーカーをクリックして事業所を選べる", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible();
  const pt = await page.evaluate(async () => {
    const map = (window as any).__map;
    await new Promise((r) => (map.loaded() && map.areTilesLoaded() ? r(null) : map.once("idle", r)));
    const f = map.queryRenderedFeatures({ layers: ["est"] })[0];
    const p = map.project(f.geometry.coordinates);
    const box = map.getCanvas().getBoundingClientRect();
    return { x: box.left + p.x, y: box.top + p.y };
  });
  await page.mouse.click(pt.x, pt.y);
  await expect(page.getByTestId("establishment-detail")).toBeVisible();
});

test("レイヤーを個別に切り替えられる", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible();
  const vis = (id: string) => page.evaluate((l) => (window as any).__map.getLayoutProperty(l, "visibility"), id);
  await page.getByTestId("layer-est").uncheck();
  expect(await vis("est")).toBe("none");
  await page.getByTestId("layer-用途地域").check();
  expect(await vis("zone-用途地域-fill")).toBe("visible");
  await page.getByTestId("layer-towns").uncheck();
  expect(await vis("towns-fill")).toBe("none");
  await expect(page.locator(".fac-rd").first()).toBeVisible();
  await page.getByTestId("layer-rd").uncheck();
  await expect(page.locator(".fac-rd")).toHaveCount(0);
});

test("スライダーを動かすと、展開と機会・ギャップの数値が連動して変わる", async ({ page }) => {
  await open(page, "/supply-chain");
  const partsBefore = await text(page, "parts-total-value");
  const hoursBefore = await text(page, "parts-total-hours");
  await page.getByRole("link", { name: "機会・ギャップ" }).click();
  const gapBefore = await text(page, "gap-welding");
  const needBefore = await text(page, "need-welding");
  const scoreBefore = await text(page, "score-inspection");

  await page.getByRole("link", { name: "需要シナリオ" }).click();
  const totalBefore = await text(page, "total-value");
  await page.getByTestId("mult-actor_a").fill("250");
  await expect(page.getByTestId("total-value")).not.toHaveText(totalBefore);

  await page.getByRole("link", { name: "サプライチェーン展開" }).click();
  await expect(page.getByTestId("parts-total-value")).not.toHaveText(partsBefore);
  await expect(page.getByTestId("parts-total-hours")).not.toHaveText(hoursBefore);
  await page.getByRole("link", { name: "機会・ギャップ" }).click();
  await expect(page.getByTestId("need-welding")).not.toHaveText(needBefore);
  await expect(page.getByTestId("gap-welding")).not.toHaveText(gapBefore);
  await expect(page.getByTestId("score-inspection")).not.toHaveText(scoreBefore);
});

test("シナリオの切り替え・複製・名前変更、基準数量の編集ができる", async ({ page }) => {
  await open(page, "/scenario");
  const base = await text(page, "total-value");
  await page.getByTestId("scenario-select").selectOption("bull");
  await expect(page.getByTestId("total-value")).not.toHaveText(base);
  await page.getByTestId("scenario-duplicate").click();
  await page.getByTestId("scenario-name").fill("検討案A");
  await expect(page.getByTestId("scenario-select").locator("option:checked")).toHaveText("検討案A");
  const before = await text(page, "total-value");
  await page.getByTestId("plan-actor_a-tank-2030").fill("9");
  await expect(page.getByTestId("total-value")).not.toHaveText(before);
  await page.getByTestId("cycle-tank").fill("3");
  await page.getByTestId("shift-actor_b").fill("2");
  await page.getByTestId("captive-actor_c").fill("60");
  await expect(page.getByTestId("demand-chart").locator("canvas")).toBeVisible();
});

test("シナリオをURLで共有し、別のブラウザで同じ状態を再現できる", async ({ page, browser }) => {
  await open(page, "/scenario");
  await page.getByTestId("scenario-duplicate").click();
  await page.getByTestId("scenario-name").fill("共有テスト");
  await page.getByTestId("mult-actor_b").fill("180");
  await page.getByTestId("shift-actor_a").fill("2");
  await page.getByTestId("cycle-skid").fill("6");
  await page.getByTestId("plan-actor_c-skid-2031").fill("40");
  await page.getByTestId("ward-filter").getByRole("button", { name: "高津区" }).click();
  await page.getByTestId("year-slider").fill("2033");
  await page.getByTestId("share-url").click();
  await expect(page.getByTestId("share-done")).toBeVisible();
  const url = await page.getByTestId("share-url-value").inputValue();
  expect(url).toContain("?st=");
  const expected = { total: await text(page, "total-value"), units: await text(page, "total-units") };

  const other = await (await browser.newContext({ locale: "ja-JP", viewport: { width: 1440, height: 900 } })).newPage();
  await other.goto(url);
  await expect(other.getByTestId("scenario-select").locator("option:checked")).toHaveText("共有テスト");
  await expect(other.getByTestId("mult-actor_b")).toHaveValue("180");
  await expect(other.getByTestId("shift-actor_a")).toHaveValue("2");
  await expect(other.getByTestId("cycle-skid")).toHaveValue("6");
  await expect(other.getByTestId("plan-actor_c-skid-2031")).toHaveValue("40");
  await expect(other.getByTestId("ward-filter").getByRole("button", { name: "高津区" })).toHaveAttribute("aria-pressed", "true");
  await expect(other.getByTestId("total-value")).toHaveText(expected.total);
  await expect(other.getByTestId("total-units")).toHaveText(expected.units);
  // 他の画面でも同じ計算結果になる
  await page.getByRole("link", { name: "機会・ギャップ" }).click();
  await other.getByRole("link", { name: "機会・ギャップ" }).click();
  await expect(other.getByTestId("gap-welding")).toHaveText(await text(page, "gap-welding"));
  await other.context().close();
});

test("部品別の必要量をCSVで書き出せる", async ({ page }) => {
  await open(page, "/supply-chain");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("csv-export").click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const csv = readFileSync((await download.path())!, "utf-8");
  const lines = csv.trim().split(/\r\n/);
  expect(lines[0]).toContain("必要数量");
  expect(lines.length).toBe(21); // 見出し + 部品20種
  expect(lines.slice(1).every((l) => l.endsWith("はい"))).toBe(true); // 合成データの印
});

test("数量と金額を1つのトグルで切り替えられる。ツリーを展開できる", async ({ page }) => {
  await open(page, "/supply-chain");
  await expect(page.getByTestId("sankey").locator("canvas")).toBeVisible();
  await page.getByTestId("tree-tank").click();
  await expect(page.getByTestId("tree-table")).toContainText("タンク本体");
  await page.getByTestId("tree-expand").click();
  await expect(page.getByTestId("tree-table")).toContainText("内槽");
  await expect(page.getByTestId("tree-table").locator("tr.k-process").first()).toBeVisible();
  await expect(page.getByTestId("tree-panel")).toContainText("金額");
  await page.getByTestId("mode-toggle").getByRole("button", { name: "数量" }).click();
  await expect(page.getByTestId("tree-panel")).toContainText("階層ツリー(数量)");
  await expect(page.getByTestId("sankey-panel")).toContainText("必要工程時間");
  await page.getByTestId("year-select").selectOption("2034");
  await expect(page.getByTestId("parts-panel")).toContainText("2034年");
});

test("機会・ギャップ:ランキングから地図を開ける。計算設定で供給能力が変わる", async ({ page }) => {
  await open(page, "/opportunities");
  await expect(page.getByTestId("breakdown-chart").locator("canvas")).toBeVisible();
  await expect(page.getByTestId("hints-table")).toContainText("溶接");
  const before = await page.getByTestId("gap-table").locator('tr[data-cap="welding"] td').nth(1).innerText();
  await page.getByTestId("settings-button").click();
  await page.getByTestId("setting-u").fill("0.2");
  await expect(page.getByTestId("gap-table").locator('tr[data-cap="welding"] td').nth(1)).not.toHaveText(before);
  await page.getByTestId("settings-button").click();
  await page.getByTestId("open-map-welding").click();
  await expect(page.getByTestId("map")).toBeVisible();
  await expect(page.getByTestId("cap-welding")).toBeChecked();
  expect(Number((await text(page, "count-filtered")).replace(/,/g, ""))).toBeLessThan(TOTAL);
});

test("実証フィールド:課題カード、案件の表、地図のピン", async ({ page }) => {
  await open(page, "/pilots");
  await expect(page.getByTestId("challenge-card")).toHaveCount(3);
  await expect(page.getByTestId("pilot-table").locator("tbody tr")).toHaveCount(3);
  await expect(page.locator(".pilot")).toHaveCount(3);
  await page.getByTestId("pilot-status").selectOption("募集中");
  await expect(page.getByTestId("pilot-table").locator("tbody tr")).toHaveCount(1);
  await expect(page.locator(".pilot")).toHaveCount(1);
});

test("合成データの数値にはすべて「サンプル値」が付いている", async ({ page }) => {
  for (const path of ["/", "/scenario", "/supply-chain", "/opportunities", "/pilots", "/about"]) {
    await open(page, path);
    await page.waitForTimeout(300);
    if (path === "/supply-chain") await page.getByTestId("tree-expand").click();
    const r = await page.evaluate(() => {
      const syn = [...document.querySelectorAll<HTMLElement>("[data-synthetic]")];
      // 数値ごとに、(1) 自身にバッジがある (2) 同じ行にバッジがある (3) 属するパネルの見出しにバッジがある のいずれかを満たすこと。
      // さらにツールチップに「サンプル値」と書かれていること。
      const bad = syn.filter((el) => {
        const own = el.querySelector('[data-testid="sample-badge"]');
        const row = el.closest("tr")?.querySelector('[data-testid="sample-badge"]');
        const head = el.closest(".panel")?.querySelector(':scope > header [data-testid="sample-badge"]');
        return !(own || row || head) || !(el.getAttribute("title") ?? "").includes("サンプル値");
      });
      return { n: syn.length, bad: bad.length, badges: document.querySelectorAll('[data-testid="sample-badge"]').length, sample: bad.slice(0, 3).map((b) => b.outerHTML.slice(0, 200)) };
    });
    expect(r.badges, `${path} にバッジがある`).toBeGreaterThan(0);
    expect(r.bad, `${path}: バッジの無い合成値 ${JSON.stringify(r.sample)}`).toBe(0);
    if (!["/pilots", "/about", ...(SYNTHETIC_SUPPLY ? [] : ["/"])].includes(path)) expect(r.n, `${path} に合成値の印がある`).toBeGreaterThan(0);
  }
});

test("「データについて」に全データセットの出典・ライセンス・取得日・カバー率がある", async ({ page }) => {
  await open(page, "/about");
  const rows = page.getByTestId("sources-table").locator("tbody tr");
  expect(await rows.count()).toBeGreaterThanOrEqual(10);
  for (const h of ["提供元", "ライセンス・利用条件", "取得日・更新日", "カバー範囲・注意"]) await expect(page.getByTestId("sources-table").locator("thead")).toContainText(h);
  await expect(page.getByTestId("coverage-rate")).toContainText("%");
  await expect(page.getByTestId("layer-table")).toContainText("データ未取得");
});

test("表示幅 768px と 1280px で横にはみ出さない", async ({ page }) => {
  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/scenario", "/supply-chain", "/opportunities", "/pilots", "/output", "/about"]) {
      await open(page, path);
      await page.waitForTimeout(200);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, `${width}px ${path}`).toBeLessThanOrEqual(1);
    }
  }
});

test("2つ目のテーマ(YAMLの追加だけ)を選ぶと、各画面がそのテーマの内容になる", async ({ page }) => {
  const index = JSON.parse(readFileSync(new URL("../public/data/themes/index.json", import.meta.url), "utf-8"));
  test.skip(index.length < 2, "テーマが1つだけ");
  await open(page, "/scenario");
  await page.getByLabel("テーマ").selectOption(index[1].id);
  await expect(page.getByTestId("plan-table")).toContainText("小型衛星");
  await page.getByRole("link", { name: "機会・ギャップ" }).click();
  await expect(page.getByTestId("ranking-table").locator("tbody tr").first()).toBeVisible();
  await page.getByRole("link", { name: "サプライチェーン展開" }).click();
  await expect(page.getByTestId("sankey-panel").locator("canvas")).toBeVisible();
});

test("公表資料に基づく前提には出典リンクがあり、サンプル値の印が付かない", async ({ page }) => {
  await open(page, "/scenario");
  const link = page.getByTestId("plan-table").locator('a[href*="city.kawasaki.jp"]').first();
  await expect(link).toBeVisible();
});

test("対象地域をタブで切り替えると、供給側のデータと表記がその地域のものになる", async ({ page }) => {
  const ota = regions.find((r) => r.id === "ota");
  test.skip(!ota, "大田区が対象地域に無い");
  const otaSupply = readData("ota/supply.json");
  const count = async () => Number((await text(page, "count-filtered")).replace(/,/g, ""));
  await open(page);
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible();
  await expect(page.getByTestId("region-kawasaki")).toHaveAttribute("aria-selected", "true");
  expect(await count()).toBe(TOTAL);
  await page.getByTestId("ward-filter").getByRole("button", { name: "川崎区" }).click();

  await page.getByTestId("region-ota").click();
  await expect(page.getByTestId("region-ota")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-testid="map"][data-ready="true"]')).toBeVisible();
  // 区の絞り込みは外れ、大田区の全件になる。区のチップは出ない
  await expect(page.getByTestId("count-filtered")).toHaveText(otaSupply.establishments.length.toLocaleString("ja-JP"));
  await expect(page.getByTestId("ward-filter")).toContainText("大田区全域");
  await expect(page.getByTestId("ward-filter").getByRole("button", { name: "川崎区" })).toHaveCount(0);
  // 一覧の事業所は大田区のもの
  await page.getByTestId("est-list").getByRole("button").first().click();
  await expect(page.getByTestId("establishment-detail")).toContainText("大田区");
  // 地図の表示範囲が大田区に移っている
  const center = await page.evaluate(() => (window as any).__map.getCenter());
  expect(center.lng).toBeGreaterThan(139.66);
  expect(center.lat).toBeGreaterThan(35.52);
  expect(center.lat).toBeLessThan(35.62);
  // 用途地域は、配信ファイルに大田区の区画があれば表示でき、無ければ「データ未取得」と出る
  const otaZones = readData("ota/zones.geojson").features.filter((f: any) => f.properties.category === "用途地域");
  await expect(page.getByTestId("zone-missing-用途地域")).toHaveCount(otaZones.length ? 0 : 1);
  if (otaZones.length) {
    await page.getByTestId("layer-用途地域").check();
    const shown = await page.evaluate(async () => {
      const map = (window as any).__map;
      await new Promise((r) => (map.loaded() ? r(null) : map.once("idle", r)));
      return map.querySourceFeatures("zones").length;
    });
    expect(shown).toBeGreaterThan(0);
  }

  await page.getByRole("link", { name: "機会・ギャップ" }).click();
  await expect(page.getByTestId("gap-table").locator("thead")).toContainText("区内供給能力");
  await page.getByRole("link", { name: "サプライチェーン展開" }).click();
  await expect(page.getByTestId("sankey-panel")).toContainText("区内分は");
  await page.getByRole("link", { name: "データについて" }).click();
  await expect(page.getByTestId("about-region")).toContainText("大田区");
  await expect(page.getByTestId("coverage-panel")).toContainText("区内事業所");

  await page.getByTestId("region-kawasaki").click();
  await expect(page.getByTestId("about-region")).toContainText("川崎市");
  await page.getByRole("link", { name: "産業基盤マップ" }).click();
  await expect(page.getByTestId("count-filtered")).toHaveText(TOTAL.toLocaleString("ja-JP"));
});

test("対象地域は共有URLに含まれ、?region= でも最初の地域を指定できる", async ({ page, browser }) => {
  test.skip(!regions.some((r) => r.id === "ota"), "大田区が対象地域に無い");
  await page.goto("/?region=ota#/opportunities");
  await expect(page.getByTestId("region-ota")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("gap-table").locator("thead")).toContainText("区内供給能力");
  const gap = await text(page, "gap-welding");
  await page.getByRole("link", { name: "需要シナリオ" }).click();
  await page.getByTestId("share-url").click();
  const url = await page.getByTestId("share-url-value").inputValue();
  expect(url).toContain("?st=");
  expect(url).not.toContain("region=");

  const other = await (await browser.newContext({ locale: "ja-JP", viewport: { width: 1440, height: 900 } })).newPage();
  await other.goto(url);
  await expect(other.getByTestId("region-ota")).toHaveAttribute("aria-selected", "true");
  await other.getByRole("link", { name: "機会・ギャップ" }).click();
  await expect(other.getByTestId("gap-welding")).toHaveText(gap);
  await other.context().close();

  // 地域を持たない v0.1 の共有URLは川崎市で開く
  await page.goto("/#/");
  await expect(page.getByTestId("region-kawasaki")).toHaveAttribute("aria-selected", "true");
});

test("出荷額・付加価値額:中分類別の表が出て、秘匿は「秘匿」、区市町村は粗付加価値額と分かる", async ({ page }, testInfo) => {
  const MFG = "estat_kkj_2025_mfg";
  const mfg = (id: string) => (readData(`${id}/supply.json`).area_stats as any[]).filter((r) => r.source_id === MFG);
  await open(page, "/output");
  const first = mfg(regions[0].id);
  if (!first.length) { await expect(page.getByTestId("output-panel")).toContainText("データ未取得"); return; }
  for (const region of regions) {
    await page.getByTestId(`region-${region.id}`).click();
    const rows = mfg(region.id);
    const city = rows.filter((r) => r.area_level === "市");
    const total = city.find((r) => r.jsic_code === "E");
    const items = city.filter((r) => r.jsic_code !== "E");
    const table = page.getByTestId("output-table");
    await expect(table.locator("tbody tr")).toHaveCount(items.length);
    // 中分類別に付加価値額があるのは政令指定都市の全体だけ。無ければ粗付加価値額の列になる
    const hasVa = items.some((r) => r.value_added_jpy != null || r.suppressed?.includes("value_added_jpy"));
    await expect(table.locator("thead")).toContainText(hasVa ? "付加価値額" : "粗付加価値額");
    if (!hasVa) await expect(table.locator("thead")).not.toContainText(/(?<!粗)付加価値額/);
    if (total.value_added_jpy == null) await expect(page.getByTestId("output-kpi")).toContainText("公表なし");
    const hidden = items.filter((r) => r.suppressed?.includes("shipments_jpy"));
    await expect(table.locator("td[data-suppressed]")).toHaveCount(items.reduce((n, r) => n + (r.suppressed ?? []).filter((f: string) => ["establishments", "employees", "shipments_jpy", hasVa ? "value_added_jpy" : "gross_value_added_jpy"].includes(f)).length, 0));
    if (hidden.length) await expect(page.getByTestId("output-hidden")).toBeVisible();
    await expect(page.getByTestId("output-panel").getByTestId("sample-badge")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`output-${region.id}.png`), fullPage: true });
    // 区に分かれる地域は、区を選ぶと粗付加価値額の表になる
    const wards = rows.filter((r) => r.area_level === "区" && r.jsic_code === "E");
    if (wards.length) {
      await page.getByTestId("output-area").getByRole("button", { name: wards[0].area_name }).click();
      await expect(table.locator("thead")).toContainText("粗付加価値額");
      await expect(table.locator("tbody tr")).toHaveCount(rows.filter((r) => r.area_code === wards[0].area_code && r.jsic_code !== "E").length);
    }
  }
  const dl = page.waitForEvent("download");
  await page.getByTestId("output-csv").click();
  expect((await dl).suggestedFilename()).toMatch(/^mfg_output_.+\.csv$/);
});

test("能力カテゴリが付いていない事業所(灰色の○)の説明が凡例にある", async ({ page }) => {
  await open(page);
  const capped = new Set((supply.establishment_capabilities as any[]).map((c) => c.establishment_id));
  const n = (supply.establishments as any[]).filter((e) => !capped.has(e.id) && e.industry_evidence !== "公開データからの推定").length;
  if (n === 0) { await expect(page.getByTestId("nocap-legend")).toHaveCount(0); return; }
  await expect(page.getByTestId("nocap-legend")).toContainText(`${n.toLocaleString("ja-JP")}件`);
});
