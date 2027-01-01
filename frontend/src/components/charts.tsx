import type { ReactNode } from "react";
import { Link } from "react-router";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { AssessmentRow, Reading, RiskDistribution, Thresholds, TrendPoint } from "@/types/api";
import { cn, formatShort, formatTime, percent, reading, unitText } from "@/utils/format";

/** Chart colours are the design tokens in index.css. */
export const COLORS = {
  low: "var(--color-low)",
  moderate: "var(--color-moderate)",
  high: "var(--color-high)",
  teal: "var(--color-teal)",
  navy: "var(--color-navy)",
  muted: "var(--color-muted)",
  grid: "var(--color-line)",
  surface: "var(--color-surface)",
};
export const axis = { stroke: COLORS.grid, tick: { fill: COLORS.muted, fontSize: 11 }, tickLine: false } as const;
const CATEGORIES = [
  { key: "low", name: "Low" },
  { key: "moderate", name: "Moderate" },
  { key: "high", name: "High" },
] as const;

export function Tip({ title, rows }: { title: string; rows: [string, string, string?][] }) {
  return (
    <div className="rounded-md border bg-surface px-3 py-2 text-sm shadow-float">
      <p className="mb-1 font-medium">{title}</p>
      {rows.map(([k, v, color]) => (
        <p key={k} className="flex items-center justify-between gap-5 text-muted">
          <span className="flex items-center gap-1.5">
            {color && <span className="size-2 rounded-full" style={{ background: color }} />}
            {k}
          </span>
          <span className="text-ink tabular-nums">{v}</span>
        </p>
      ))}
    </div>
  );
}
interface TipArgs<T> {
  active?: boolean;
  payload?: readonly { payload?: T }[];
}
/** Adapts Recharts' untyped tooltip payload to a typed render function. */
export const tip =
  <T,>(render: (row: T) => ReactNode) =>
  ({ active, payload }: TipArgs<T>) => {
    const row = payload?.[0]?.payload;
    return active && row ? render(row) : null;
  };

export function Figure({ label, height = 220, children }: { label: string; height?: number; children: ReactNode }) {
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children as React.ReactElement}
      </ResponsiveContainer>
    </div>
  );
}

export function Legend() {
  return (
    <ul className="flex flex-wrap gap-4 text-xs text-muted">
      {CATEGORIES.map((c) => (
        <li key={c.key} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: COLORS[c.key] }} />
          {c.name}
        </li>
      ))}
    </ul>
  );
}

/** Arc lengths are proportional to assessed patients. A small gap separates non-empty segments. */
export function Distribution({ data, linked }: { data: RiskDistribution; linked?: boolean }) {
  const assessed = data.low + data.moderate + data.high;
  if (!assessed) return <p className="py-8 text-center text-sm text-muted">No assessments yet.</p>;
  const rows = [...CATEGORIES].reverse().map((c) => ({ ...c, value: data[c.key], share: data[c.key] / assessed }));
  const separated = rows.filter((r) => r.value).length > 1;
  return (
    <div className="@container/ring">
      <div className="flex items-center justify-evenly gap-4 py-1 @max-[18rem]/ring:flex-col">
        <div className="relative w-[42%] max-w-44 shrink-0 @max-[18rem]/ring:w-32">
          <svg viewBox="0 0 120 120" className="aspect-square w-full -rotate-90" aria-hidden>
            {rows.map(({ key, share }, index) => {
              if (!share) return null;
              const offset = rows.slice(0, index).reduce((sum, r) => sum + r.share * 100, 0);
              const gap = separated ? Math.min(.65, share * 8) : 0;
              return <circle key={key} cx="60" cy="60" r="51" pathLength="100" fill="none" stroke={COLORS[key]}
                strokeWidth="15" strokeDasharray={`${share * 100 - gap} 100`} strokeDashoffset={-offset - gap / 2} />;
            })}
          </svg>
          <p className="absolute inset-0 flex flex-col items-center justify-center text-xs text-muted">
            <strong className="text-[clamp(1.25rem,8cqi,2rem)] leading-tight font-semibold tracking-tighter text-ink">{assessed}</strong>
            Assessed
          </p>
        </div>
        <dl className="w-full max-w-56 flex-1 space-y-3 @max-[18rem]/ring:max-w-none">
          {rows.map((c) => (
            <div key={c.key} className="relative flex items-center justify-between gap-x-2 text-sm @max-[23rem]/ring:flex-wrap">
              <dt className="flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: COLORS[c.key] }} aria-hidden />
                {linked ? (
                  <Link to={`/patients?category=${c.key}`} className="rounded-sm after:absolute after:inset-0 hover:text-teal-dark hover:underline">
                    {c.name}
                  </Link>
                ) : c.name}
              </dt>
              <dd className="flex items-center gap-2 tabular-nums @max-[23rem]/ring:w-full @max-[23rem]/ring:pl-[1.125rem]">
                <strong className="font-semibold">{c.value}</strong>
                <span className="w-13 text-right text-xs text-muted @max-[23rem]/ring:text-left">{percent(c.share)}</span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {data.unassessed > 0 && <p className="mt-3 border-t pt-3 text-xs text-muted">{data.unassessed} patients have no assessment yet.</p>}
    </div>
  );
}

/** Horizontal bars with the value beside each one, so no axis or tooltip is needed. */
export function CountBars({ rows, max, format = String }: { rows: { name: string; value: number; note?: string }[]; max?: number; format?: (v: number) => string }) {
  const top = max ?? Math.max(...rows.map((r) => r.value), 0.0001);
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_minmax(4rem,1fr)_auto] items-center gap-x-3 gap-y-4 text-sm">
      {rows.map((r) => (
        <div key={r.name} className="contents">
          <dt>
            {r.name}
            {r.note && <span className="block text-xs text-muted">{r.note}</span>}
          </dt>
          <dd aria-hidden className="rounded-full bg-sunken">
            <span className="block h-2.5 rounded-full bg-teal" style={{ width: `${(r.value / top) * 100}%` }} />
          </dd>
          <dd className="text-right font-medium tabular-nums">{format(r.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One estimate with its interval on a fixed scale. The same mark is used wherever the product shows an interval. */
export function IntervalMark({ value, low, high, from, to, reference }: { value: number; low: number; high: number; from: number; to: number; reference?: number }) {
  const at = (v: number) => `${((Math.min(Math.max(v, from), to) - from) / (to - from)) * 100}%`;
  return (
    <span className="relative block h-3.5" aria-hidden>
      <span className="absolute top-1.5 h-0.5 w-full rounded-full bg-line" />
      {reference !== undefined && <span className="absolute top-0 h-3.5 w-px bg-line-strong" style={{ left: at(reference) }} />}
      <span className="absolute top-1 h-1.5 rounded-sm bg-teal/35" style={{ left: at(low), width: `calc(${at(high)} - ${at(low)})` }} />
      <span className="absolute top-0 h-3.5 w-[3px] -translate-x-1/2 rounded-full bg-navy" style={{ left: at(value) }} />
    </span>
  );
}

/** Where a result lies against its reference range. The band is the range; the mark is the result. */
export function RangeBar({ r }: { r: Reading }) {
  if (r.ref_low === null || r.ref_high === null) return null;
  const width = r.ref_high - r.ref_low || 1;
  const from = Math.min(r.value, r.ref_low) - width * 0.35;
  const to = Math.max(r.value, r.ref_high) + width * 0.35;
  const at = (v: number) => ((v - from) / (to - from)) * 100;
  const out = r.value < r.ref_low || r.value > r.ref_high;
  return (
    <span className="relative block h-3.5 w-full min-w-20" aria-hidden>
      <span className="absolute top-1.5 h-0.5 w-full rounded-full bg-line" />
      <span className="absolute top-1 h-1.5 rounded-sm bg-teal/35" style={{ left: `${at(r.ref_low)}%`, width: `${at(r.ref_high) - at(r.ref_low)}%` }} />
      <span className={cn("absolute top-0 h-3.5 w-[3px] -translate-x-1/2 rounded-full", out ? "bg-high" : "bg-navy")} style={{ left: `${at(r.value)}%` }} />
    </span>
  );
}

export function Sparkline({ rows, label }: { rows: Reading[]; label: string }) {
  const data = [...rows].reverse().slice(-12);
  if (data.length < 2) return <span className="block h-7" />;
  const values = data.map((r) => r.value);
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const x = (i: number) => 2 + (i / (data.length - 1)) * 92;
  const y = (v: number) => (max === min ? 14 : 24 - ((v - min) / (max - min)) * 20);
  return (
    <svg viewBox="0 0 96 28" preserveAspectRatio="none" className="h-7 w-full overflow-visible" role="img" aria-label={label}>
      <polyline points={data.map((r, i) => `${x(i)},${y(r.value)}`).join(" ")} fill="none" stroke={COLORS.teal} strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <line x1={x(data.length - 1)} x2={x(data.length - 1)} y1={y(values.at(-1)!)} y2={y(values.at(-1)!)} stroke={COLORS.navy} strokeWidth={6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Adds the days without assessments, so the time axis stays even. */
export function fillDays(points: TrendPoint[]): TrendPoint[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return points;
  const byDate = new Map(points.map((p) => [p.date, p]));
  const out: TrendPoint[] = [];
  for (let t = Date.parse(first.date); t <= Date.parse(last.date); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    out.push(byDate.get(date) ?? { date, assessed: 0, mean_probability: 0, low: 0, moderate: 0, high: 0 });
  }
  return out;
}

export type TrendMode = "patients" | "probability";
function TrendTip(r: TrendPoint) {
  return (
    <Tip
      title={formatShort(r.date)}
      rows={[
        ["High", String(r.high), COLORS.high],
        ["Moderate", String(r.moderate), COLORS.moderate],
        ["Low", String(r.low), COLORS.low],
        ["Mean probability", r.assessed ? percent(r.mean_probability) : "None"],
      ]}
    />
  );
}
export function TrendChart({ data, mode = "patients", height = 230 }: { data: TrendPoint[]; mode?: TrendMode; height?: number }) {
  if (!data.length) return <p className="py-10 text-center text-sm text-muted">No assessments in this period.</p>;
  const days = fillDays(data);
  const margin = { top: 8, right: 8, bottom: 0, left: -14 };
  const x = <XAxis dataKey="date" tickFormatter={formatShort} minTickGap={24} {...axis} />;
  if (mode === "probability")
    return (
      <Figure label="Mean predicted probability of assessed patients each day" height={height}>
        <LineChart data={days.map((d) => ({ ...d, mean_probability: d.assessed ? d.mean_probability : null }))} margin={margin}>
          <CartesianGrid vertical={false} stroke={COLORS.grid} />
          {x}
          <YAxis domain={[0, "auto"]} tickFormatter={(v: number) => percent(v, 0)} {...axis} axisLine={false} />
          <Tooltip cursor={{ stroke: COLORS.muted }} content={tip<TrendPoint>(TrendTip)} />
          <Line dataKey="mean_probability" stroke={COLORS.teal} strokeWidth={2} dot={{ r: 3.5, fill: COLORS.teal, stroke: COLORS.surface, strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </Figure>
    );
  return (
    <Figure label="Patients assessed each day by risk category" height={height}>
      <BarChart data={days} margin={margin}>
        <CartesianGrid vertical={false} stroke={COLORS.grid} />
        {x}
        <YAxis allowDecimals={false} {...axis} axisLine={false} />
        <Tooltip cursor={{ fill: "var(--color-sunken)" }} content={tip<TrendPoint>(TrendTip)} />
        {CATEGORIES.map((c) => (
          <Bar key={c.key} dataKey={c.key} stackId="r" fill={COLORS[c.key]} stroke={COLORS.surface} strokeWidth={1} maxBarSize={24} isAnimationActive={false} />
        ))}
      </BarChart>
    </Figure>
  );
}

export function RiskHistory({ rows, thresholds, height = 220 }: { rows: AssessmentRow[]; thresholds?: Pick<Thresholds, "moderate" | "high">; height?: number }) {
  const data = [...rows].reverse().map((r) => ({ ...r, band: [r.interval_low, r.interval_high] }));
  const top = Math.min(1, 0.1 * Math.ceil(10 * Math.max(...rows.map((r) => r.interval_high), (thresholds?.high ?? 0) * 1.25)));
  return (
    <Figure label="Predicted probability over time with model range" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: thresholds ? 88 : 12, bottom: 0, left: -8 }}>
        <CartesianGrid vertical={false} stroke={COLORS.grid} />
        <XAxis dataKey="index_time" tickFormatter={formatShort} minTickGap={28} {...axis} />
        <YAxis domain={[0, top]} tickFormatter={(v: number) => percent(v, 0)} {...axis} axisLine={false} />
        {thresholds &&
          (["moderate", "high"] as const).map((k) => (
            <ReferenceLine
              key={k}
              y={thresholds[k]}
              stroke={COLORS.muted}
              strokeDasharray="6 4"
              strokeWidth={1}
              label={{ value: `${k === "high" ? "High" : "Moderate"} ${percent(thresholds[k])}`, position: "right", fill: COLORS.muted, fontSize: 11 }}
            />
          ))}
        <Tooltip
          content={tip<AssessmentRow>((r) => (
            <Tip
              title={formatTime(r.index_time)}
              rows={[
                ["Probability", percent(r.probability)],
                ["Model range", `${percent(r.interval_low)} to ${percent(r.interval_high)}`],
                ["NEWS2", r.news2_total === null ? "Not available" : String(r.news2_total)],
              ]}
            />
          ))}
        />
        <Area dataKey="band" stroke="none" fill={COLORS.teal} fillOpacity={0.12} isAnimationActive={false} />
        <Line dataKey="probability" stroke={COLORS.teal} strokeWidth={2} dot={{ r: 4, fill: COLORS.teal, stroke: COLORS.surface, strokeWidth: 2 }} isAnimationActive={false} />
      </ComposedChart>
    </Figure>
  );
}

export function ReadingChart({ rows }: { rows: Reading[] }) {
  const latest = rows[0];
  if (!latest) return null;
  const data = [...rows].reverse();
  const values = rows.map((r) => r.value);
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const pad = Math.max((max - min) * 0.25, Math.abs(max) * 0.03, 0.2);
  const domain: [number, number] = [min - pad, max + pad];
  const out = (latest.ref_low !== null && latest.value < latest.ref_low) || (latest.ref_high !== null && latest.value > latest.ref_high);
  return (
    <div className="border-t border-l p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm text-muted">{latest.label}</h3>
        <span className={cn("text-lg font-semibold tabular-nums", out && "text-high-ink")}>
          {reading(latest.value, latest.unit)}
          {out && <span className="ml-1 text-xs font-normal">{latest.ref_low !== null && latest.value < latest.ref_low ? "below range" : "above range"}</span>}
        </span>
      </div>
      <Figure label={`${latest.label} over time, latest ${reading(latest.value, latest.unit)}`} height={84}>
        <LineChart data={data} margin={{ top: 8, right: 6, bottom: 2, left: 6 }}>
          <XAxis dataKey="observed_at" hide />
          <YAxis domain={domain} hide />
          {latest.ref_low !== null && latest.ref_high !== null && (
            <ReferenceArea y1={Math.max(latest.ref_low, domain[0])} y2={Math.min(latest.ref_high, domain[1])} fill={COLORS.teal} fillOpacity={0.07} />
          )}
          <Tooltip content={tip<Reading>((r) => <Tip title={formatTime(r.observed_at)} rows={[[r.label, reading(r.value, r.unit)]]} />)} />
          <Line dataKey="value" stroke={COLORS.teal} strokeWidth={2} dot={data.length < 9 ? { r: 3, fill: COLORS.teal, strokeWidth: 0 } : false} isAnimationActive={false} />
        </LineChart>
      </Figure>
      <p className="text-xs text-muted">
        {latest.ref_low !== null && latest.ref_high !== null ? `Reference ${latest.ref_low} to ${latest.ref_high} ${unitText(latest.unit)}` : "No reference range"}
      </p>
    </div>
  );
}
