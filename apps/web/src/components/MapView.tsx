import maplibregl, { type Map as MlMap, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, type MutableRefObject } from "react";
import type { Shape } from "../lib/data";

/** 背景は国土地理院の淡色地図 */
export const BASE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    gsi: {
      type: "raster", tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 18,
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer">国土地理院</a>',
    },
  },
  layers: [{ id: "gsi", type: "raster", source: "gsi", paint: { "raster-opacity": 0.85 } }],
};
export type Bounds = [[number, number], [number, number]];

/** マーカーの描き方。fill = 塗り(根拠あり)、hollow = 輪郭のみ(能力が産業分類からの推定)、inferred = 破線の輪郭+中心点(製造業であること自体が公開データからの推定) */
export type MarkerVariant = "fill" | "hollow" | "inferred";

/** 形と色、描き方でマーカー画像を作る */
export function markerImage(shape: Shape, color: string, variant: MarkerVariant, size = 28): ImageData {
  const hollow = variant !== "fill";
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const m = size / 2;
  const r = size / 2 - 4;
  g.beginPath();
  const poly = (pts: [number, number][]) => { pts.forEach(([x, y], i) => (i ? g.lineTo(m + x * r, m + y * r) : g.moveTo(m + x * r, m + y * r))); g.closePath(); };
  const ngon = (n: number, rot: number) => poly(Array.from({ length: n }, (_, i) => [Math.cos(rot + (i * 2 * Math.PI) / n), Math.sin(rot + (i * 2 * Math.PI) / n)] as [number, number]));
  switch (shape) {
    case "circle": g.arc(m, m, r * 0.9, 0, Math.PI * 2); break;
    case "square": poly([[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]]); break;
    case "triangle": ngon(3, -Math.PI / 2); break;
    case "invtriangle": ngon(3, Math.PI / 2); break;
    case "diamond": ngon(4, 0); break;
    case "pentagon": ngon(5, -Math.PI / 2); break;
    case "cross": poly([[-0.3, -1], [0.3, -1], [0.3, -0.3], [1, -0.3], [1, 0.3], [0.3, 0.3], [0.3, 1], [-0.3, 1], [-0.3, 0.3], [-1, 0.3], [-1, -0.3], [-0.3, -0.3]]); break;
  }
  g.fillStyle = variant === "inferred" ? "rgba(255,255,255,0.95)" : hollow ? "rgba(255,255,255,0.75)" : color;
  g.fill();
  g.lineWidth = hollow ? 3 : 1.5;
  g.strokeStyle = hollow ? color : "#ffffff";
  if (variant === "inferred") {
    // 白い下地の上に、太い破線の輪郭と中心の点。輪郭のみ(hollow)と小さい表示でも見分けられるようにする
    g.lineWidth = size / 7;
    g.setLineDash([size / 5.5, size / 7]);
    g.lineCap = "butt";
  }
  g.stroke();
  if (variant === "inferred") {
    g.setLineDash([]);
    g.beginPath();
    g.arc(m, m, size / 7.5, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
  }
  return g.getImageData(0, 0, size, size);
}

export function MapView({ mapRef, onReady, bounds, className = "map", testId = "map" }: {
  mapRef: MutableRefObject<MlMap | null>;
  /** 初期表示範囲 [[西, 南], [東, 北]]。作成後に変えても追従しない(地域を変えるときは key を変えて作り直す) */
  bounds: Bounds;
  onReady: (map: MlMap) => void | (() => void);
  className?: string;
  testId?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = new maplibregl.Map({ container: el.current!, style: BASE_STYLE, bounds, fitBoundsOptions: { padding: 20 }, attributionControl: { compact: false } });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    mapRef.current = map;
    (window as any).__map = map; // 画面テスト用
    let cleanup: void | (() => void);
    map.on("load", () => { cleanup = onReady(map); el.current?.setAttribute("data-ready", "true"); });
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); cleanup?.(); map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={el} className={className} data-testid={testId} />;
}
