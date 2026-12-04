import { locationQuotient } from "@kid/engine";
import maplibregl, { type GeoJSONSource, type Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { censusStats, isInferred } from "@kid/schema";
import { MapView, markerImage, type MarkerVariant } from "../components/MapView";
import { Chart, NoData, Panel, SampleBadge, V } from "../components/ui";
import { capStyle, type EstablishmentView } from "../lib/data";
import { num, provOf, roadEstimate, AVG_SPEED_KMH, ROAD_FACTOR } from "../lib/format";
import { EMPTY_MAP_FILTER, useStore } from "../lib/store";

const BANDS = ["1-4", "5-9", "10-29", "30-99", "100-299", "300+"];
const BAND_SIZE: Record<string, number> = { "1-4": 0.5, "5-9": 0.6, "10-29": 0.72, "30-99": 0.86, "100-299": 1.0, "300+": 1.2, "不明": 0.5 };
const CHORO = {
  establishments: { label: "製造業事業所数", breaks: [1, 5, 10, 20, 50], unit: "事業所" },
  employees: { label: "製造業従業者数", breaks: [10, 50, 100, 500, 1000], unit: "人" },
} as const;
const CHORO_COLORS = ["#f7fbff", "#c6dbef", "#9ecae1", "#6baed6", "#3182bd", "#08519c"];
const ZONES = [
  { key: "用途地域", label: "用途地域(工業系)", color: "#7b3294", dash: [1, 0] },
  { key: "工業用地", label: "工業用地", color: "#a6611a", dash: [3, 2] },
  { key: "土地利用転換", label: "土地利用転換エリア", color: "#018571", dash: [1, 2] },
] as const;
const FAC_GROUPS = [
  { key: "rd", label: "研究開発・支援拠点", cats: ["研究開発", "支援"], mark: "◆" },
  { key: "logi", label: "物流インフラ", cats: ["港湾", "IC", "貨物駅", "空港", "需要地"], mark: "▲" },
  { key: "edu", label: "人材(教育機関・区別の製造業従業者数)", cats: ["教育"], mark: "■" },
] as const;
const CONNECT_CATS = ["需要地", "港湾", "空港", "IC", "貨物駅"];

type LayerKey = "est" | "towns" | "用途地域" | "工業用地" | "土地利用転換" | "rd" | "logi" | "edu";

const VARIANT_KEY: Record<MarkerVariant, string> = { fill: "f", hollow: "h", inferred: "i" };
const NONE_COLOR = "#888888";
const NONE_INFERRED_COLOR = "#3d3d3d"; // 能力不明かつ推定。灰色の輪郭のみ(能力不明)と区別できる濃さにする

function iconUrl(shape: Parameters<typeof markerImage>[0], color: string, variant: MarkerVariant) {
  const img = markerImage(shape, color, variant, 20);
  const c = document.createElement("canvas");
  c.width = c.height = 20;
  c.getContext("2d")!.putImageData(img, 0, 0);
  return c.toDataURL();
}

export function MapPage() {
  const { data, wards, mapFilter, selectedEstablishment, set } = useStore();
  const d = data!;
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ est: true, towns: true, 用途地域: false, 工業用地: false, 土地利用転換: true, rd: true, logi: true, edu: false });
  const [metric, setMetric] = useState<keyof typeof CHORO>("establishments");
  const [bounds, setBounds] = useState<maplibregl.LngLatBounds | null>(null);
  const caps = d.reference.capabilities;
  const capIndex = useMemo(() => new Map(caps.map((c, i) => [c.id, i])), [caps]);
  const icons = useMemo(() => caps.map((_, i) => { const s = capStyle(i); return { fill: iconUrl(s.shape, s.color, "fill"), hollow: iconUrl(s.shape, s.color, "hollow"), inferred: iconUrl(s.shape, s.color, "inferred") }; }), [caps]);
  const noCapTotal = useMemo(() => d.establishments.filter((e) => !e.caps.length && !isInferred(e)).length, [d]);
  const noneIcons = useMemo(() => ({ hollow: iconUrl("circle", NONE_COLOR, "hollow"), inferred: iconUrl("circle", NONE_INFERRED_COLOR, "inferred") }), []);
  const inferredTotal = useMemo(() => d.establishments.filter(isInferred).length, [d]);
  const standards = useMemo(() => [...new Set(d.supply.certifications.map((c) => c.standard))].sort(), [d]);
  const estLayer = d.reference.layers["establishments"];
  const estProv = provOf(d.sources, d.supply.establishments[0]);
  /* 事業所数・従業者数は経済センサスの行だけを使う(出荷額・付加価値額の行は調査も年も違う) */
  const areaStats = useMemo(() => censusStats(d.supply.area_stats), [d]);
  const statProv = provOf(d.sources, areaStats[0]);

  /* フィルタ */
  const filtered = useMemo(() => d.establishments.filter((e) => {
    if (wards.length && !wards.includes(e.ward)) return false;
    if (mapFilter.caps.length && !e.caps.some((c) => mapFilter.caps.includes(c.capability_id))) return false;
    if (mapFilter.bands.length && !mapFilter.bands.includes(e.employee_band)) return false;
    if (mapFilter.cert && !e.certs.some((c) => c.standard === mapFilter.cert)) return false;
    if (mapFilter.subsidy && !e.subsidies) return false;
    if (mapFilter.patent && !e.patents) return false;
    if (mapFilter.noInferred && isInferred(e)) return false;
    return true;
  }), [d, wards, mapFilter]);

  const primary = useCallback((e: EstablishmentView) => (mapFilter.caps.length ? e.caps.find((c) => mapFilter.caps.includes(c.capability_id)) : undefined) ?? e.caps[0], [mapFilter.caps]);

  const estGeo = useMemo(() => ({
    type: "FeatureCollection" as const,
    features: filtered.map((e) => {
      const p = primary(e);
      const v = VARIANT_KEY[isInferred(e) ? "inferred" : p?.evidence === "産業分類からの推定" ? "hollow" : "fill"];
      return {
        type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [e.lon, e.lat] },
        properties: { id: e.id, icon: p ? `cap-${p.capability_id}-${v}` : isInferred(e) ? "cap-none-i" : "cap-none", size: isInferred(e) ? Math.max(0.62, BAND_SIZE[e.employee_band]) : BAND_SIZE[e.employee_band] },
      };
    }),
  }), [filtered, primary]);

  const townGeo = useMemo(() => {
    const stat = new Map(areaStats.filter((s) => s.area_level === "町丁" && s.jsic_code === "E").map((s) => [s.area_code, s]));
    return {
      type: "FeatureCollection" as const,
      features: d.towns.features.filter((f) => !wards.length || wards.includes(f.properties.ward)).map((f) => ({
        ...f, properties: { ...f.properties, establishments: stat.get(f.properties.area_code)?.establishments ?? null, employees: stat.get(f.properties.area_code)?.employees ?? null },
      })),
    };
  }, [d, wards, areaStats]);

  /* 地図の初期化 */
  const onReady = useCallback((map: MlMap) => {
    caps.forEach((c, i) => {
      const s = capStyle(i);
      for (const v of ["fill", "hollow", "inferred"] as const) map.addImage(`cap-${c.id}-${VARIANT_KEY[v]}`, markerImage(s.shape, s.color, v));
    });
    map.addImage("cap-none", markerImage("circle", NONE_COLOR, "hollow"));
    map.addImage("cap-none-i", markerImage("circle", NONE_INFERRED_COLOR, "inferred"));
    map.addSource("towns", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "towns-fill", type: "fill", source: "towns", paint: { "fill-color": "#ffffff", "fill-opacity": 0.6 } });
    map.addLayer({ id: "towns-line", type: "line", source: "towns", paint: { "line-color": "#8a99ad", "line-width": 0.4 } });
    map.addSource("zones", { type: "geojson", data: d.zones as any });
    for (const z of ZONES) {
      map.addLayer({ id: `zone-${z.key}-fill`, type: "fill", source: "zones", filter: ["==", ["get", "category"], z.key], paint: { "fill-color": z.color, "fill-opacity": 0.22 } });
      map.addLayer({ id: `zone-${z.key}-line`, type: "line", source: "zones", filter: ["==", ["get", "category"], z.key], paint: { "line-color": z.color, "line-width": 2.2, "line-dasharray": z.dash as any } });
    }
    map.addSource("est", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "est-selected", type: "circle", source: "est", filter: ["==", ["get", "id"], ""], paint: { "circle-radius": 16, "circle-color": "rgba(255,221,0,0.35)", "circle-stroke-color": "#111", "circle-stroke-width": 2 } });
    map.addLayer({ id: "est", type: "symbol", source: "est", layout: { "icon-image": ["get", "icon"], "icon-size": ["get", "size"], "icon-allow-overlap": true, "icon-ignore-placement": true } });
    map.on("click", "est", (ev) => { const id = ev.features?.[0]?.properties?.id; if (id) useStore.getState().set({ selectedEstablishment: id }); });
    map.on("mouseenter", "est", () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", "est", () => (map.getCanvas().style.cursor = ""));
    const upd = () => setBounds(map.getBounds());
    map.on("moveend", upd);
    upd();
    setReady(true);
  }, [caps, d]);

  /* データとレイヤー表示の反映 */
  useEffect(() => { if (ready) (mapRef.current!.getSource("est") as GeoJSONSource).setData(estGeo as any); }, [ready, estGeo]);
  useEffect(() => { if (ready) (mapRef.current!.getSource("towns") as GeoJSONSource).setData(townGeo as any); }, [ready, townGeo]);
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const b = CHORO[metric].breaks;
    const step: any[] = ["step", ["coalesce", ["get", metric], 0], CHORO_COLORS[0]];
    b.forEach((v, i) => step.push(v, CHORO_COLORS[i + 1]));
    map.setPaintProperty("towns-fill", "fill-color", step);
    const vis = (on: boolean) => (on ? "visible" : "none");
    map.setLayoutProperty("towns-fill", "visibility", vis(layers.towns));
    map.setLayoutProperty("towns-line", "visibility", vis(layers.towns));
    map.setLayoutProperty("est", "visibility", vis(layers.est));
    map.setLayoutProperty("est-selected", "visibility", vis(layers.est));
    for (const z of ZONES) { map.setLayoutProperty(`zone-${z.key}-fill`, "visibility", vis(layers[z.key])); map.setLayoutProperty(`zone-${z.key}-line`, "visibility", vis(layers[z.key])); }
  }, [ready, layers, metric]);
  useEffect(() => { if (ready) mapRef.current!.setFilter("est-selected", ["==", ["get", "id"], selectedEstablishment ?? ""]); }, [ready, selectedEstablishment]);

  /* 拠点・人材は記号と名称を併記した HTML マーカー */
  const wardStats = useMemo(() => areaStats.filter((s) => s.area_level === "区" && s.jsic_code === "E"), [areaStats]);
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const ms: maplibregl.Marker[] = [];
    for (const g of FAC_GROUPS) {
      if (!layers[g.key]) continue;
      for (const f of d.supply.facilities.filter((x) => (g.cats as readonly string[]).includes(x.category))) {
        const el = document.createElement("div");
        el.className = `facmark fac-${g.key}`;
        el.title = `${f.name}(${f.category})\n${f.description}\n${provOf(d.sources, f).text}`;
        el.textContent = `${g.mark} ${f.name}${f.is_synthetic ? "(サンプル値)" : ""}`;
        ms.push(new maplibregl.Marker({ element: el, anchor: "left" }).setLngLat([f.lon, f.lat]).addTo(map));
      }
    }
    if (layers.edu) {
      for (const s of wardStats) {
        const fs = d.towns.features.filter((f) => f.properties.area_code.startsWith(s.area_code));
        if (!fs.length) continue;
        let x = 0, y = 0, n = 0;
        for (const f of fs) { const c = (f.geometry.type === "Polygon" ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0]) as [number, number][]; x += c[0][0]; y += c[0][1]; n++; }
        const el = document.createElement("div");
        el.className = "facmark fac-ward";
        el.title = provOf(d.sources, s).text;
        el.textContent = `${s.area_name} 製造業従業者 ${num(s.employees)}人${s.is_synthetic ? "(サンプル値)" : ""}`;
        ms.push(new maplibregl.Marker({ element: el }).setLngLat([x / n, y / n]).addTo(map));
      }
    }
    return () => ms.forEach((m) => m.remove());
  }, [ready, layers.rd, layers.logi, layers.edu, d, wardStats]);

  /* 集計 */
  const inView = useMemo(() => (bounds ? filtered.filter((e) => bounds.contains([e.lon, e.lat])) : filtered), [filtered, bounds]);
  const capCounts = useMemo(() => caps.map((c) => ({ c, n: inView.filter((e) => e.caps.some((x) => x.capability_id === c.id)).length })), [caps, inView]);
  const lq = useMemo(() => {
    const emp = (level: string, code: string) => areaStats.find((s) => s.area_level === level && s.jsic_code === code)?.employees ?? null;
    const cityM = emp("市", "E"), natM = emp("全国", "E");
    return caps.map((c) => {
      const sum = (level: string) => { const v = c.jsic_codes.map((j) => emp(level, j)); return v.some((x) => x != null) ? v.reduce<number>((s, x) => s + (x ?? 0), 0) : null; };
      return { c, lq: c.jsic_codes.length ? locationQuotient(sum("市"), cityM, sum("全国"), natM) : null };
    });
  }, [caps, areaStats]);
  const barOption = useMemo(() => ({
    grid: { left: 150, right: 30, top: 6, bottom: 20 },
    xAxis: { type: "value" as const, minInterval: 1 },
    yAxis: { type: "category" as const, inverse: true, data: capCounts.map((x) => x.c.name), axisLabel: { fontSize: 11, width: 140, overflow: "truncate" as const } },
    tooltip: { trigger: "axis" as const, axisPointer: { type: "shadow" as const }, valueFormatter: (v: any) => `${v} 事業所${estProv.synthetic ? "(サンプル値)" : ""}` },
    series: [{ type: "bar" as const, data: capCounts.map((x, i) => ({ value: x.n, itemStyle: { color: capStyle(i).color } })), label: { show: true, position: "right" as const, fontSize: 10 } }],
  }), [capCounts, estProv.synthetic]);

  const sel = selectedEstablishment ? d.establishments.find((e) => e.id === selectedEstablishment) : null;
  useEffect(() => { if (ready && sel) mapRef.current!.easeTo({ center: [sel.lon, sel.lat], zoom: Math.max(mapRef.current!.getZoom(), 13.5) }); }, [ready, sel]);
  const toggle = <K extends keyof typeof mapFilter>(k: K, v: string) => {
    const cur = mapFilter[k] as unknown as string[];
    set({ mapFilter: { ...mapFilter, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] } });
  };
  const L = (k: LayerKey, label: string, extra?: React.ReactNode) => (
    <label className="check"><input type="checkbox" checked={layers[k]} onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })} data-testid={`layer-${k}`} />{label}{extra}</label>
  );

  return (
    <div className="page mappage">
      <aside className="side left">
        <Panel title="レイヤー">
          {L("est", "事業所", estLayer?.status === "サンプル" ? <SampleBadge /> : null)}
          {L("towns", "町丁別の製造業(階級区分図)", statProv.synthetic ? <SampleBadge /> : null)}
          <div className="sub">
            <select value={metric} onChange={(e) => setMetric(e.target.value as any)} aria-label="階級区分図の指標" data-testid="choro-metric">
              <option value="establishments">事業所数</option><option value="employees">従業者数</option>
            </select>
            <ul className="legend choro" title={statProv.text}>
              {CHORO_COLORS.map((c, i) => { const b = CHORO[metric].breaks; return <li key={c}><i style={{ background: c }} />{i === 0 ? `${b[0]}未満` : i === b.length ? `${b[i - 1]}以上` : `${b[i - 1]}〜${b[i] - 1}`}</li>; })}
            </ul>
          </div>
          {ZONES.map((z) => <div key={z.key}>{L(z.key, z.label, <><i className="zonekey" style={{ borderColor: z.color, borderStyle: z.dash[1] ? "dashed" : "solid" }} />{d.zones.features.some((f) => f.properties.category === z.key && f.properties.is_synthetic) && <SampleBadge />}{!d.zones.features.some((f) => f.properties.category === z.key) && <span className="status ls-データ未取得" data-testid={`zone-missing-${z.key}`}>データ未取得</span>}</>)}</div>)}
          {FAC_GROUPS.map((g) => <div key={g.key}>{L(g.key, `${g.mark} ${g.label}`, d.supply.facilities.some((f) => f.is_synthetic) ? <SampleBadge /> : null)}</div>)}
          <div className="check muted" title={d.reference.layers["transactions"]?.note}>企業間の取引関係 <NoData /></div>
        </Panel>
        <Panel title="フィルタ" actions={<button type="button" className="link" onClick={() => set({ mapFilter: EMPTY_MAP_FILTER })} data-testid="filter-reset">解除</button>}>
          <h3>能力カテゴリ</h3>
          <ul className="legend caps" data-testid="cap-filter">
            {caps.map((c, i) => (
              <li key={c.id}>
                <label className="check">
                  <input type="checkbox" checked={mapFilter.caps.includes(c.id)} onChange={() => toggle("caps", c.id)} data-testid={`cap-${c.id}`} />
                  <img src={icons[i].fill} alt="" width={16} height={16} /><span title={c.note}>{c.name}</span>
                </label>
              </li>
            ))}
          </ul>
          <p className="note"><img src={icons[0].fill} alt="塗りつぶし" width={14} height={14} /> 根拠あり(調査・名簿・自社Web) <img src={icons[0].hollow} alt="輪郭のみ" width={14} height={14} /> 能力が産業分類からの推定。大きさは従業者規模。</p>
          {noCapTotal > 0 && <p className="note" data-testid="nocap-legend"><img src={noneIcons.hollow} alt="灰色の輪郭のみの丸" width={14} height={14} /> 灰色の○は、能力カテゴリが付いていない事業所({num(noCapTotal)}件)。製造業ではあるが、どの能力に当たるかを示す情報が無いもの。</p>}
          {inferredTotal > 0 && (
            <div data-testid="inferred-legend">
              <p className="note"><img src={noneIcons.inferred} alt="破線の輪郭と中心の点" width={14} height={14} /> <img src={icons[0].inferred} alt="" width={14} height={14} /> 破線+中心の点は、製造業であること自体が<b>公開データからの推定</b>(認定・特許から判定。{num(inferredTotal)}件)。開発だけの会社や、工場が{d.region.local_label}に無い会社が混じります。</p>
              <label className="check"><input type="checkbox" checked={!mapFilter.noInferred} onChange={(e) => set({ mapFilter: { ...mapFilter, noInferred: !e.target.checked } })} data-testid="show-inferred" />推定の事業所を表示</label>
            </div>
          )}
          <h3>従業者規模</h3>
          <div className="chips">{BANDS.map((b) => <button type="button" key={b} className={"chip" + (mapFilter.bands.includes(b) ? " on" : "")} aria-pressed={mapFilter.bands.includes(b)} onClick={() => toggle("bands", b)}>{b}人</button>)}</div>
          <h3>保有認証</h3>
          <select value={mapFilter.cert} onChange={(e) => set({ mapFilter: { ...mapFilter, cert: e.target.value } })} data-testid="cert-filter">
            <option value="">指定なし</option>{standards.map((s) => <option key={s}>{s}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={mapFilter.subsidy} onChange={(e) => set({ mapFilter: { ...mapFilter, subsidy: e.target.checked } })} />補助金採択あり</label>
          <label className="check"><input type="checkbox" checked={mapFilter.patent} onChange={(e) => set({ mapFilter: { ...mapFilter, patent: e.target.checked } })} />特許あり</label>
        </Panel>
      </aside>

      <div className="mapwrap"><MapView mapRef={mapRef} onReady={onReady} bounds={d.region.bounds} /></div>

      <aside className="side right">
        {sel ? (
          <Panel title="事業所の詳細" prov={provOf(d.sources, sel)} testId="establishment-detail" actions={<button type="button" className="link" onClick={() => set({ selectedEstablishment: null })}>閉じる</button>}>
            <h3 data-testid="detail-name">{sel.name}{isInferred(sel) && <span className="badge estimate" data-testid="detail-inferred" title="業種の届出が無く、認定・特許の情報から製造業と推定した事業所">推定</span>}</h3>
            <dl className="detail">
              {isInferred(sel) && <><dt>製造業の根拠</dt><dd>{sel.industry_evidence}<span className="ev">{sel.inference_note}</span></dd></>}
              <dt>所在地</dt><dd>{sel.address}(位置の精度:{sel.geocode_level})</dd>
              <dt>能力</dt><dd>{!sel.caps.length && "—"}<ul>{sel.caps.map((c) => <li key={c.capability_id}>{d.capabilities.get(c.capability_id)?.name}<span className="ev">根拠:{c.evidence}</span></li>)}</ul></dd>
              <dt>主要設備</dt><dd>{sel.caps.filter((c) => c.equipment).map((c) => c.equipment).join("、") || "—"}</dd>
              <dt>従業者規模</dt><dd><V prov={provOf(d.sources, sel)}>{sel.employee_band === "不明" ? "不明" : `${sel.employee_band}人`}{sel.employees != null ? `(${num(sel.employees)}人)` : ""}</V>{sel.employees_basis ? <span className="ev">{sel.employees_basis}</span> : null}</dd>
              <dt>認証</dt><dd>{sel.certs.map((c) => c.standard).join("、") || "—"}</dd>
              <dt>補助金・特許</dt><dd><V prov={provOf(d.sources, d.supply.corporate_activities[0] ?? sel)}>補助金 {sel.subsidies}件/特許 {sel.patents}件</V></dd>
              <dt>出典</dt><dd>{d.sources.get(sel.source_id)?.title ?? sel.source_id}</dd>
              <dt>データ取得日</dt><dd>{sel.retrieved_at}</dd>
            </dl>
            <h3>サプライチェーン接続性 <span className="badge estimate" title={`直線距離×${ROAD_FACTOR}、平均時速${AVG_SPEED_KMH}kmで換算した概算。経路計算ではありません`}>概算</span></h3>
            <table className="t small" data-testid="connectivity">
              <thead><tr><th>行き先</th><th className="n">道路距離</th><th className="n">所要時間</th></tr></thead>
              <tbody>
                {d.supply.facilities.filter((f) => CONNECT_CATS.includes(f.category)).map((f) => {
                  const r = roadEstimate(sel.lat, sel.lon, f.lat, f.lon);
                  const p = provOf(d.sources, sel, f);
                  return <tr key={f.id}><th>{f.name}{p.synthetic && <SampleBadge />}</th><td className="n" title={p.text}>約{num(r.km, 1)}km</td><td className="n" title={p.text}>約{num(r.minutes)}分</td></tr>;
                })}
              </tbody>
            </table>
            <p className="note">企業間の取引関係:<NoData note="有料データのため。入手できた場合のみ線で表示します" /></p>
          </Panel>
        ) : (
          <Panel title="集計(表示範囲内)" prov={estProv} testId="map-summary">
            <p className="kpi"><V prov={estProv}><b data-testid="count-in-view">{num(inView.length)}</b> 事業所</V><span className="muted">/絞り込み後の全体 <span data-testid="count-filtered">{num(filtered.length)}</span></span></p>
            {inferredTotal > 0 && <p className="note" data-testid="inferred-in-view">うち公開データからの推定 {num(inView.filter(isInferred).length)} 事業所</p>}
            <h3>能力別件数</h3>
            <Chart option={barOption} height={300} testId="cap-bar" />
            <h3>特化係数(全国比){statProv.synthetic && <SampleBadge />}</h3>
            <table className="t small" data-testid="lq-table">
              <thead><tr><th>能力カテゴリ</th><th className="n">特化係数</th></tr></thead>
              <tbody>{lq.map((x) => <tr key={x.c.id}><th>{x.c.name}</th><td className="n" title={statProv.text}>{x.lq == null ? "—(対応する産業分類なし)" : num(x.lq, 2)}</td></tr>)}</tbody>
            </table>
            <p className="note">能力カテゴリに対応する産業小分類の従業者数を合算して算出。1を超えると全国より集積している。</p>
          </Panel>
        )}
        <Panel title="事業所の一覧(表示範囲内)" prov={estProv}>
          <ul className="estlist" data-testid="est-list">
            {inView.slice(0, 40).map((e) => (
              <li key={e.id}><button type="button" className={"link" + (e.id === selectedEstablishment ? " cur" : "")} onClick={() => set({ selectedEstablishment: e.id })}>{e.name}</button>{isInferred(e) && <span className="badge estimate">推定</span>}<span className="muted"> {e.ward}・{e.employee_band}人</span></li>
            ))}
          </ul>
          {inView.length > 40 && <p className="note">ほか {num(inView.length - 40)} 件。地図を拡大するか、フィルタで絞り込んでください。</p>}
        </Panel>
      </aside>
    </div>
  );
}
