import type { Reading } from "@/types/api";

/** Vital signs in the order clinicians read them. Anything else keeps its original order, after these. */
const ORDER = ["heart_rate", "systolic_bp", "diastolic_bp", "respiratory_rate", "spo2", "temperature"];
const rank = (code: string) => (ORDER.includes(code) ? ORDER.indexOf(code) : ORDER.length);

/** Rows arrive newest first; keeps the newest reading of each measurement. */
export function latestByCode(rows: Reading[]): Reading[] {
  const seen = new Map<string, Reading>();
  for (const r of rows) if (!seen.has(r.code)) seen.set(r.code, r);
  return [...seen.values()].sort((a, b) => rank(a.code) - rank(b.code));
}
export const rangeFlag = (r: Reading): "below" | "above" | null =>
  r.ref_low !== null && r.value < r.ref_low ? "below" : r.ref_high !== null && r.value > r.ref_high ? "above" : null;

export function groupByCode(rows: Reading[]): Reading[][] {
  const groups = new Map<string, Reading[]>();
  for (const r of rows) groups.set(r.code, [...(groups.get(r.code) ?? []), r]);
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b)).map(([, rows]) => rows);
}

/** Arranges readings as tests by times, newest time first. Gaps stay empty: nothing is carried forward. */
export function flowsheet(rows: Reading[], columns: number) {
  const all = [...new Set(rows.map((r) => r.observed_at))].sort((a, b) => Date.parse(b) - Date.parse(a));
  const times = all.slice(0, columns);
  return {
    times,
    total: all.length,
    rows: groupByCode(rows).map((g) => {
      const at = new Map(g.toReversed().map((r) => [r.observed_at, r]));
      return { first: g[0]!, cells: times.map((t) => at.get(t)) };
    }),
  };
}
