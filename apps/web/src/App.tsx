import { useEffect, useState } from "react";
import { NavLink, Route, Routes } from "react-router-dom";
import { loadData } from "./lib/data";
import { initialRegionId, readSharedFromUrl, startUrlSync, useStore } from "./lib/store";
import { AboutPage } from "./pages/AboutPage";
import { MapPage } from "./pages/MapPage";
import { OutputPage } from "./pages/OutputPage";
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
  const region = s.data.region;
  const loc = region.local_label;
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
        {region.wards.length > 1 ? (
          <>
            <button type="button" className={"chip" + (s.wards.length === 0 ? " on" : "")} aria-pressed={s.wards.length === 0} onClick={() => s.set({ wards: [] })}>全区</button>
            {region.wards.map((w) => (
              <button type="button" key={w} className={"chip" + (s.wards.includes(w) ? " on" : "")} aria-pressed={s.wards.includes(w)} onClick={() => toggleWard(w)}>{w}</button>
            ))}
          </>
        ) : (
          <button type="button" className="chip on" aria-pressed title={`${region.name}は区全体を1つの地域として扱います`}>{region.name}全域</button>
        )}
        <button type="button" className="chip" disabled title={`周辺圏(${region.surrounding})は、${region.name}の表示では供給能力に数えていません。調達先の比率としてだけ使っています`}>周辺圏(供給能力に含めず)</button>
      </fieldset>
      <div className="seg" role="group" aria-label="表示の単位" data-testid="mode-toggle">
        <button type="button" className={s.mode === "qty" ? "on" : ""} aria-pressed={s.mode === "qty"} onClick={() => s.set({ mode: "qty" })}>数量</button>
        <button type="button" className={s.mode === "value" ? "on" : ""} aria-pressed={s.mode === "value"} onClick={() => s.set({ mode: "value" })}>金額</button>
      </div>
      <div className="settings">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="settings-button">計算設定</button>
        {open && (
          <div className="popover" data-testid="settings-popover">
            <p>{loc}供給能力は従業者数からの概算です(7.4節)。</p>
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
  const { data, error, init, set, setRegion, loadingRegion } = useStore();
  useEffect(() => {
    const shared = readSharedFromUrl();
    loadData(initialRegionId(shared)).then((d) => { init(d, shared); }).catch((e) => set({ error: String(e?.message ?? e) }));
    return startUrlSync();
  }, [init, set]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">産業機会ダッシュボード</div>
        {data && (
          <div className="regiontabs" role="tablist" aria-label="対象地域" data-testid="region-tabs">
            {data.regions.map((r) => (
              <button type="button" role="tab" key={r.id} aria-selected={r.id === data.region.id} className={r.id === data.region.id ? "on" : ""}
                disabled={loadingRegion != null} onClick={() => setRegion(r.id)} data-testid={`region-${r.id}`}>{r.name}{loadingRegion === r.id ? "…" : ""}</button>
            ))}
          </div>
        )}
        <nav aria-label="画面">
          {NAV.map((n, i) => (
            <NavLink key={n.path} to={n.path} end={n.path === "/"} aria-description={n.step}>
              <span className="stepno">{i + 1}</span>{n.label}
            </NavLink>
          ))}
          <NavLink to="/output" className="aboutlink">出荷額・付加価値額</NavLink>
          <NavLink to="/about">データについて</NavLink>
        </nav>
      </header>
      <SharedControls />
      <main>
        {error && <div className="error" role="alert">データを読み込めませんでした:{error}</div>}
        {!data && !error && <div className="loading">読み込み中…</div>}
        {data && (
          // 地図は対象地域ごとに作り直す(表示範囲とレイヤーの中身が変わるため)
          <Routes>
            <Route path="/" element={<MapPage key={data.region.id} />} />
            <Route path="/scenario" element={<ScenarioPage />} />
            <Route path="/supply-chain" element={<SupplyChainPage />} />
            <Route path="/opportunities" element={<OpportunityPage />} />
            <Route path="/pilots" element={<PilotsPage />} />
            <Route path="/output" element={<OutputPage key={data.region.id} />} />
            <Route path="/about" element={<AboutPage />} />
          </Routes>
        )}
      </main>
      <footer className="foot">背景地図:国土地理院(地理院タイル)/町丁境界:総務省統計局 e-Stat/需要の予測ではなく、利用者が置いた前提を展開した計算結果です。</footer>
    </div>
  );
}
