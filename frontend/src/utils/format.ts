import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** Teaches the merger our own size names from index.css, so a class passed to a component replaces its default. */
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["2xs", "display"], spacing: ["control", "control-sm", "topbar", "sidebar", "sidebar-min", "rail"], shadow: ["float", "modal"] } },
});
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export const percent = (value: number, digits = 1) => {
  const v = value * 100;
  if (v > 0 && v < 0.1) return "<0.1%";
  return `${v.toFixed(digits)}%`;
};

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const shortFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Date-only strings have no time zone, so they are read as local dates to avoid shifting by a day. */
const parse = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00` : iso);
export const formatDate = (iso: string) => dateFmt.format(parse(iso));
export const formatShort = (iso: string) => shortFmt.format(parse(iso));
const longFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric" });
const clockFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
export const formatLong = (iso: string) => longFmt.format(parse(iso));
export const formatClock = (iso: string) => clockFmt.format(parse(iso));
export const formatTime = (iso: string) => timeFmt.format(parse(iso));
/** Evidence built from structured data states times in UTC. Shows them like every other time on screen. */
export const localTimes = (text: string) => text.replace(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(?: UTC)?/g, (_, d: string, t: string) => formatTime(`${d}T${t}:00Z`));

const relative = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
export function formatRelative(iso: string, now = Date.now()) {
  const seconds = (parse(iso).getTime() - now) / 1000;
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [30, "day"],
    [12, "month"],
  ];
  let value = seconds;
  for (const [size, unit] of steps) {
    if (Math.abs(value) < size) return relative.format(Math.round(value), unit);
    value /= size;
  }
  return relative.format(Math.round(value), "year");
}

export const sentence = (text: string) => {
  if (text === "xgboost") return "XGBoost";
  const t = text.replaceAll("_", " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Units as clinicians write them. */
export const unitText = (unit: string) => unit.replace("10^9", "10⁹");
export const reading = (value: number, unit: string) => {
  if (unit === "yes/no") return value ? "Yes" : "No";
  return `${Number(value.toFixed(2))}${unit === "%" ? "" : " "}${unitText(unit)}`;
};

const NAMES: Record<string, string> = {
  spo2: "Oxygen saturation",
  systolic_bp: "Systolic blood pressure",
  wbc: "White cell count",
  crp: "C-reactive protein",
  copd: "COPD",
  sex_male: "Male sex",
  diabetes: "Diabetes",
  prior_admissions_12m: "Admissions in prior 12 months",
};
/** Readable name of a model input or NEWS2 component. */
export const featureName = (code: string): string => (code.endsWith("_change_24h") ? `${featureName(code.slice(0, -11))}, 24 h change` : (NAMES[code] ?? sentence(code)));
