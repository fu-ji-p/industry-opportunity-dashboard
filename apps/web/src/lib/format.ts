import type { Provenance, Source } from "@kid/schema";

const nf0 = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 });

export const num = (v: number | null | undefined, digits = 0) =>
  v == null || Number.isNaN(v) ? "—" : (digits === 0 ? nf0 : digits === 1 ? nf1 : nf2).format(v);

/** 金額を億円・万円でまとめる */
export function yen(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1e12) return `${nf2.format(v / 1e12)}兆円`;
  if (a >= 1e8) return `${nf1.format(v / 1e8)}億円`;
  if (a >= 1e4) return `${nf0.format(v / 1e4)}万円`;
  return `${nf0.format(v)}円`;
}
export const pct = (v: number | null | undefined, digits = 0) => (v == null || Number.isNaN(v) ? "—" : `${(v * 100).toFixed(digits)}%`);
export const hours = (v: number | null | undefined) => (v == null ? "—" : `${nf0.format(v)}時間`);

export interface Prov { text: string; synthetic: boolean }

/** ツールチップに出す出典・取得日の文言を作る */
export function provOf(sources: Map<string, Source>, ...records: (Pick<Provenance, "source_id" | "retrieved_at" | "is_synthetic"> | null | undefined)[]): Prov {
  const rs = records.filter(Boolean) as Provenance[];
  const titles = [...new Set(rs.map((r) => sources.get(r.source_id)?.title ?? r.source_id))];
  const dates = [...new Set(rs.map((r) => r.retrieved_at))].sort();
  const synthetic = rs.some((r) => r.is_synthetic);
  return { text: `出典: ${titles.join("、") || "—"}\n取得日: ${dates.join("、") || "—"}${synthetic ? "\nサンプル値(合成データ)" : ""}`, synthetic };
}

export function downloadCsv(filename: string, rows: (string | number | null)[][]) {
  const esc = (v: string | number | null) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 直線距離(km) */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
/** 道路距離と所要時間の概算(docs/decisions.md #6)。直線距離×1.3、平均時速25km */
export const ROAD_FACTOR = 1.3;
export const AVG_SPEED_KMH = 25;
export function roadEstimate(lat1: number, lon1: number, lat2: number, lon2: number) {
  const km = haversineKm(lat1, lon1, lat2, lon2) * ROAD_FACTOR;
  return { km, minutes: (km / AVG_SPEED_KMH) * 60 };
}
