import maplibregl, { type Map as MlMap } from "maplibre-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import { MapView, type Bounds } from "../components/MapView";
import { Panel, SampleBadge } from "../components/ui";
import { provOf } from "../lib/format";
import { useStore } from "../lib/store";

const STATUS_MARK: Record<string, string> = { 募集中: "●", 実施中: "▲", 完了: "■" };

export function PilotsPage() {
  const { data, themeId } = useStore();
  const d = data!;
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("");
  const pilots = d.pilots.pilots.filter((p) => p.theme_id === themeId && (!status || p.status === status));
  const challenges = d.pilots.challenges.filter((c) => c.theme_id === themeId);
  const onReady = useCallback(() => setReady(true), []);
  useEffect(() => {
    if (!ready) return;
    const ms = pilots.filter((p) => p.lat != null && p.lon != null).map((p) => {
      const el = document.createElement("div");
      el.className = `facmark pilot st-${p.status}`;
      el.title = `${p.title}\n${p.company}/${p.site}\n${provOf(d.sources, p).text}`;
      el.textContent = `${STATUS_MARK[p.status]} ${p.title}${p.is_synthetic ? "(サンプル値)" : ""}`;
      return new maplibregl.Marker({ element: el, anchor: "left" }).setLngLat([p.lon!, p.lat!]).addTo(mapRef.current!);
    });
    return () => ms.forEach((m) => m.remove());
  }, [ready, pilots, d]);
  const anySyn = [...pilots, ...challenges].some((x) => x.is_synthetic);
  // 実証案件は需要テーマにひもづく地域共通の一覧。地図は対象地域と案件の場所の両方が入る範囲で開く
  const [bounds] = useState<Bounds>(() => {
    const [[w, s], [e, n]] = d.region.bounds;
    const pts = d.pilots.pilots.filter((p) => p.theme_id === themeId && p.lat != null && p.lon != null);
    return [[Math.min(w, ...pts.map((p) => p.lon!)), Math.min(s, ...pts.map((p) => p.lat!))], [Math.max(e, ...pts.map((p) => p.lon!)), Math.max(n, ...pts.map((p) => p.lat!))]];
  });

  return (
    <div className="page stack">
      <Panel title="需要家の現場課題" testId="challenge-panel" prov={challenges[0] ? provOf(d.sources, challenges[0]) : undefined}>
        {challenges.length ? (
          <div className="cards">
            {challenges.map((c) => (
              <article className="card" key={c.id} title={provOf(d.sources, c).text} data-testid="challenge-card">
                <header><span className={`status st-${c.recruiting}`}>{c.recruiting}</span>{c.is_synthetic && <SampleBadge />}</header>
                <h3>{c.challenge}</h3>
                <dl><dt>需要家</dt><dd>{c.actor_name}</dd><dt>現場</dt><dd>{c.site}</dd><dt>求める技術</dt><dd>{c.wanted_tech}</dd></dl>
              </article>
            ))}
          </div>
        ) : <p className="note">このテーマの課題カードは未登録です。data/manual/challenges.csv に追加してください。</p>}
      </Panel>
      <div className="grid2">
        <Panel title="実証案件" testId="pilot-panel" prov={pilots[0] ? provOf(d.sources, pilots[0]) : undefined}
          actions={<label className="inline">状態<select value={status} onChange={(e) => setStatus(e.target.value)} data-testid="pilot-status"><option value="">すべて</option><option>募集中</option><option>実施中</option><option>完了</option></select></label>}>
          <div className="scroll">
            <table className="t" data-testid="pilot-table">
              <thead><tr><th>案件名</th><th>実施企業</th><th>場所</th><th>技術分野</th><th>期間</th><th>状態</th></tr></thead>
              <tbody>
                {pilots.map((p) => (
                  <tr key={p.id} title={provOf(d.sources, p).text}>
                    <th>{p.title}{p.is_synthetic && <SampleBadge />}</th><td>{p.company}</td><td>{p.site}</td><td>{p.tech_area}</td><td>{p.start ?? "—"}〜{p.end ?? ""}</td>
                    <td><span className={`status st-${p.status}`}>{STATUS_MARK[p.status]} {p.status}</span></td>
                  </tr>
                ))}
                {!pilots.length && <tr><td colSpan={6} className="muted">該当する実証案件はありません。</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="note">MVPでは data/manual/pilots.csv と challenges.csv を手入力で管理します。{anySyn && "現在の内容は記入例です。"}実証案件と課題は需要テーマにひもづく一覧で、対象地域({d.regions.map((r) => r.name).join("・")})を切り替えても同じ内容です。</p>
        </Panel>
        <Panel title="実証場所"><div className="mapbox"><MapView mapRef={mapRef} onReady={onReady} bounds={bounds} testId="pilot-map" /></div></Panel>
      </div>
    </div>
  );
}
