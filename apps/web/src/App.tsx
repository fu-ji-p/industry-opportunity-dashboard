import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { loadData, WARDS } from "./lib/data";
import { readSharedFromUrl, startUrlSync, useStore } from "./lib/store";
import { AboutPage } from "./pages/AboutPage";
import { MapPage } from "./pages/MapPage";
import { OpportunityPage } from "./pages/OpportunityPage";
import { PilotsPage } from "./pages/PilotsPage";
import { ScenarioPage } from "./pages/ScenarioPage";
import { SupplyChainPage } from "./pages/SupplyChainPage";

export const NAV = [
  { path: "/", label: "産業基盤マップ", step: "供給を知る" },
  { path: "/scenario", label: "需要シナリオ", step: "需要を置く" },
  { path: "/supply-chain", label: "サプライチェーン展開", step: "展開する" },
  { path: "/opportunities", label: "機会・ギャップ", step: "機会を見つける" },
  { path: "/pilots", label: "実証フィールド", step: "実証につなぐ" },
];

function SharedControls() {
  const s = useStore();
  const [open, setOpen] = useState(false);
  if (!s.data) return null;
  const list = s.scenarios[s.themeId];
  const toggleWard = (w: string) => s.set({ wards: s.wards.includes(w) ? s.wards.filter((x) => x !== w) : [...s.wards, w] });
  const surrounding = s.data.reference.layers["surrounding"];
  return (
    <div className="controls" data-testid="shared-controls">
      <label>テーマ
        <select value={s.themeId} onChange={(e) => s.setTheme(e.target.value)} data-testid="theme-select">
          {s.data.themeIndex.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </label>
      <label>シナリオ
        <select value={s.activeId[s.themeId]} onChange={(e) => s.set({ activeId: { ...s.activeId, [s.themeId]: e.target.value } })} data-testid="scenario-select">
          {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </label>
      <fieldset className="wards" data-testid="ward-filter">
        <legend>地域</legend>
        <button type="button" className={"chip" + (s.wards.length === 0 ? " on" : "")} aria-pressed={s.wards.length === 0} onClick={() => s.set({ wards: [] })}>全区</button>
        {WARDS.map((w) => (
          <button type="button" key={w} className={"chip" + (s.wards.includes(w) ? " on" : "")} aria-pressed={s.wards.includes(w)} onClick={() => toggleWard(w)}>{w}</button>
        ))}
        <button type="button" className="chip" disabled title={surrounding?.note ?? "周辺圏(神奈川県、東京都大田区、横浜市)の事業所データは未取得です"}>周辺圏(データ未取得)</button>
      </fieldset>
      <div className="seg" role="group" aria-label="表示の単位" data-testid="mode-toggle">
        <button type="button" className={s.mode === "qty" ? "on" : ""} aria-pressed={s.mode === "qty"} onClick={() => s.set({ mode: "qty" })}>数量</button>
        <button type="button" className={s.mode === "value" ? "on" : ""} aria-pressed={s.mode === "value"} onClick={() => s.set({ mode: "value" })}>金額</button>
      </div>
      <div className="settings">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="settings-button">計算設定</button>
        {open && (
          <div className="popover" data-testid="settings-popover">
            <p>市内供給能力は従業者数からの概算です(7.4節)。</p>
            <label>新規需要に向けられる割合 u
              <input type="number" min={0} max={1} step={0.01} value={s.u} data-testid="setting-u"
                onChange={(e) => s.set({ u: Math.min(1, Math.max(0, Number(e.target.value))) })} />
            </label>
            <label>従業者1人あたりの年間工程時間 g
              <input type="number" min={0} max={3000} step={50} value={s.g ?? s.data.reference.defaults.hours_per_employee_year} data-testid="setting-g"
                onChange={(e) => s.set({ g: Number(e.target.value) })} />
            </label>
            <button type="button" onClick={() => s.set({ u: s.data!.reference.defaults.new_demand_share, g: null })}>既定値に戻す</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function App() {
  const { data, error, init, set } = useStore();
  useEffect(() => {
    loadData().then((d) => { init(d, readSharedFromUrl()); }).catch((e) => set({ error: String(e?.message ?? e) }));
    return startUrlSync();
  }, [init, set]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">川崎市 産業機会ダッシュボード</div>
        <nav aria-label="画面">
          {NAV.map((n, i) => (
            <NavLink key={n.path} to={n.path} end={n.path === "/"} aria-description={n.step}>
              <span className="stepno">{i + 1}</span>{n.label}
            </NavLink>
          ))}
          <NavLink to="/about" className="aboutlink">データについて</NavLink>
        </nav>
      </header>
      <SharedControls />
      <main>
        {error && <div className="error" role="alert">データを読み込めませんでした:{error}</div>}
        {!data && !error && <div className="loading">読み込み中…</div>}
        {data && (
          <Routes>
            <Route path="/" element={<MapPage />} />
            <Route path="/scenario" element={<ScenarioPage />} />
            <Route path="/supply-chain" element={<SupplyChainPage />} />
            <Route path="/opportunities" element={<OpportunityPage />} />
            <Route path="/pilots" element={<PilotsPage />} />
            <Route path="/about" element={<AboutPage />} />
          </Routes>
        )}
      </main>
      <footer className="foot">背景地図:国土地理院(地理院タイル)/町丁境界:総務省統計局 e-Stat/需要の予測ではなく、利用者が置いた前提を展開した計算結果です。</footer>
    </div>
  );
}
