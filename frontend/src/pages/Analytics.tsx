import { Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import { COLORS, CountBars, Distribution, Legend } from "@/components/charts";
import { RiskBadge, reviewText } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, LoadingRows, PageSkeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/page";
import { Panel, PanelHeader, Stat, StatStrip } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import { TrendPanel } from "@/features/trend";
import { useAuth } from "@/hooks/useAuth";
import { showError, usePopulation, useTrend } from "@/hooks/useData";
import { api, query } from "@/services/api";
import type { NamedCount, Population, ReviewStatus, RiskCategory, RiskGroup } from "@/types/api";
import { percent, sentence } from "@/utils/format";

const Section = ({ title, note, children }: { title: string; note: string; children: ReactNode }) => (
  <section className="space-y-4">
    <div>
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="text-sm text-muted">{note}</p>
    </div>
    {children}
  </section>
);

function Counts({ title, note, rows, label = sentence }: { title: string; note?: string; rows: NamedCount[]; label?: (name: string) => string }) {
  const total = rows.reduce((n, r) => n + r.count, 0) || 1;
  return (
    <Panel>
      <PanelHeader title={title} note={note} />
      <div className="p-4">
        <CountBars rows={rows.map((r) => ({ name: label(r.name), value: r.count }))} format={(v) => `${v} (${percent(v / total, 0)})`} />
      </div>
    </Panel>
  );
}

/** Patients per group, split by risk category, with the group's mean probability. */
function RiskBy({ title, note, head, rows }: { title: string; note: string; head: string; rows: RiskGroup[] }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return (
    <Panel>
      <PanelHeader title={title} note={note} action={<Legend />} />
      <TableFrame label={title} stack>
        <thead>
          <tr>
            <th scope="col">{head}</th>
            <th scope="col" className="w-1/2">
              Patients by risk category
            </th>
            <th scope="col" className="num max-sm:hidden">
              Patients
            </th>
            <th scope="col" className="num">
              Mean risk
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row" className={head === "Age" ? "whitespace-nowrap" : undefined}>
                {r.name}
                <span className="block text-xs font-normal text-muted sm:hidden">{r.count} patients</span>
              </th>
              <td>
                <span
                  className="flex h-3 gap-0.5 overflow-hidden rounded-full"
                  role="img"
                  aria-label={`${r.low} low, ${r.moderate} moderate, ${r.high} high`}
                  title={`${r.low} low, ${r.moderate} moderate, ${r.high} high`}
                  style={{ width: `${(r.count / max) * 100}%` }}
                >
                  {(["low", "moderate", "high"] as const).map(
                    (k) => r[k] > 0 && <span key={k} className="min-w-1 last:rounded-r-[3px]" style={{ flexGrow: r[k], flexBasis: 0, background: COLORS[k] }} />,
                  )}
                </span>
              </td>
              <td className="num max-sm:hidden">{r.count}</td>
              <td data-label="Mean risk" className="num">
                {percent(r.mean_probability)}
              </td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
    </Panel>
  );
}

const STATUSES: ReviewStatus[] = ["pending", "agreed", "disagreed", "needs_information"];
function Reviews({ rows, days }: { rows: Population["reviews"]; days: number }) {
  const n = (c: RiskCategory, s: ReviewStatus) => rows.find((r) => r.category === c && r.status === s)?.count ?? 0;
  return (
    <Panel>
      <PanelHeader title="Clinician review" note={`Assessments of the last ${days} days by risk category and review decision`} />
      <TableFrame label="Clinician review" stack>
        <thead>
          <tr>
            <th scope="col">Category</th>
            {STATUSES.map((s) => (
              <th key={s} scope="col" className="num">
                {sentence(reviewText[s].replace("Clinician ", ""))}
              </th>
            ))}
            <th scope="col" className="num">
              Reviewed
            </th>
          </tr>
        </thead>
        <tbody>
          {(["high", "moderate", "low"] as const).map((c) => {
            const total = STATUSES.reduce((t, s) => t + n(c, s), 0);
            return (
              <tr key={c}>
                <th scope="row">
                  <RiskBadge category={c} />
                </th>
                {STATUSES.map((s) => (
                  <td data-label={reviewText[s]} key={s} className="num">
                    {n(c, s)}
                  </td>
                ))}
                <td data-label="Reviewed" className="num font-semibold">
                  {total ? percent(1 - n(c, "pending") / total, 0) : "None"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </TableFrame>
    </Panel>
  );
}

export default function Analytics() {
  const { can } = useAuth();
  const [days, setDays] = useState(30);
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState("");
  const trend = useTrend(days, status);
  const population = usePopulation(days, status);
  const exportCsv = () => {
    setExporting(true);
    api
      .download("/analytics/assessments.csv" + query({ days, status }), `assessments-${status || "all"}-${days}d.csv`)
      .catch(showError)
      .finally(() => setExporting(false));
  };
  return (
    <>
      <PageHeader
        title="Clinical Analytics"
        note="Track risk, assessment activity and clinical reviews across the monitored population."
        actions={
          can("patients:read") && (
            <Button variant="secondary" loading={exporting} onClick={exportCsv}>
              {!exporting && <Download aria-hidden />}
              Export assessments (CSV)
            </Button>
          )
        }
      />
      <div className="mb-5 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 sm:flex sm:flex-wrap">
        <label htmlFor="population" className="text-sm font-medium">
          Population
        </label>
        <Select id="population" className="w-full sm:w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="inpatient">Inpatient</option>
          <option value="discharged">Discharged</option>
          <option value="outpatient">Outpatient</option>
        </Select>
        <label htmlFor="period" className="text-sm font-medium">
          Period
        </label>
        <Select id="period" className="w-full sm:w-48" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 14, 30, 90, 365].map((n) => (
            <option key={n} value={n}>
              Last {n} days
            </option>
          ))}
        </Select>
      </div>
      <Async query={population} skeleton={<PageSkeleton />}>
        {(p) => {
          const completed = p.reviews.reduce((n, r) => n + r.count, 0);
          const reviewed = p.reviews.reduce((n, r) => n + (r.status === "pending" ? 0 : r.count), 0);
          const sum = (key: RiskCategory) => p.by_age.reduce((n, r) => n + r[key], 0);
          const high = sum("high"),
            moderate = sum("moderate"),
            low = sum("low");
          const total = high + moderate + low;
          return total ? (
            <div className="space-y-6">
              <StatStrip>
                <Stat label="Patients assessed" value={total} note={`${p.admission_status.find((c) => c.name === "inpatient")?.count ?? 0} admitted now`} />
                <Stat tone="high" label="High risk share" value={percent(high / total)} note={`${high} of ${total} patients`} />
                <Stat label="Assessments saved" value={completed} note="Includes repeat assessments" />
                <Stat label="Reviewed by a clinician" value={percent(reviewed / completed)} note={`${reviewed} of ${completed} assessments`} />
              </StatStrip>
              <div className="grid items-stretch gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(20rem,1fr)]">
                <Async
                  query={trend}
                  skeleton={
                    <Panel>
                      <LoadingRows />
                    </Panel>
                  }
                >
                  {(rows) => <TrendPanel title="Assessment activity" rows={rows} note="One result per patient per UTC day, by source-data time" height={220} />}
                </Async>
                <Panel>
                  <PanelHeader title="Risk distribution" note="Latest assessment per patient in this period" />
                  <div className="p-5">
                    <Distribution data={{ low, moderate, high, total, unassessed: 0 }} />
                  </div>
                </Panel>
              </div>
              <Section title="Population breakdown" note="Current patient details for people assessed in the selected period.">
                <div className="grid gap-5 md:grid-cols-3">
                  <Counts title="Age in years" rows={p.age_bands} label={(n) => n} />
                  <Counts title="Admission status" rows={p.admission_status} />
                  <Counts title="Sex" rows={p.sex} />
                </div>
                <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
                  <RiskBy title="Risk by primary diagnosis" note="Small groups vary by chance" head="Primary diagnosis" rows={p.by_diagnosis} />
                  <RiskBy title="Risk by age" note="Latest assessment per patient" head="Age" rows={p.by_age} />
                </div>
              </Section>
              <Reviews rows={p.reviews} days={days} />
            </div>
          ) : (
            <Panel className="p-8 text-center">No assessments in this population and period. Try a longer period or another admission status.</Panel>
          );
        }}
      </Async>
    </>
  );
}
