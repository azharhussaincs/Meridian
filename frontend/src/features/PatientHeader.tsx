import { inWindow, predictionWindow } from "@/utils/window";
import { ChevronRight, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { AdmissionLabel, Avatar, ReviewLabel, RiskBadge } from "@/components/risk";
import { type Crumb, Trail } from "@/components/ui/page";
import { useAssessments } from "@/hooks/useData";
import type { PatientDetail } from "@/types/api";
import { formatDate, formatRelative, percent, sentence } from "@/utils/format";

/** The newest saved estimate, or a plain statement that there is none. */

function LatestRisk({ id }: { id: string }) {
  const { data } = useAssessments(id);
  const a = data?.[0];
  if (!data) return <div className="h-18 w-72" />;
  if (!a)
    return (
      <div className="rounded-lg border border-dashed border-line-strong/60 px-4 py-3">
        <RiskBadge category={null} />
        <p className="mt-1 text-xs text-muted">Run an assessment to estimate the risk of ICU transfer.</p>
      </div>
    );
  return (
    <Link to={`/assessments/${a.id}`} className="group flex items-center gap-4 rounded-lg border bg-canvas px-3 py-3 transition-colors hover:border-line-strong">
      <span className="text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums">{percent(a.probability)}</span>
      <span className="text-xs text-muted">
        <span className="flex items-center gap-2">
          <RiskBadge category={a.category} />
          {inWindow(a.index_time, a.open_encounter) ? "ICU transfer · 48 h" : "Historical · ICU transfer"}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2.5">
          <span title={predictionWindow(a.index_time)}>{sentence(formatRelative(a.index_time))}</span>
          <span className="[&>span]:text-xs">
            <ReviewLabel status={a.review_status} />
          </span>
        </span>
      </span>
      <ChevronRight className="size-4 text-line-strong transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

/** Who this is and what matters most. The same strip opens the clinical workspace and the risk assessment. */
export function PatientHeader({ p, trail, title, risk = true, actions }: { p: PatientDetail; trail: Crumb[]; title?: string; risk?: boolean; actions?: ReactNode }) {
  const facts: [string, ReactNode][] = [
    ["Primary diagnosis", p.primary_diagnosis ?? "Not recorded"],
    [
      "Admission status",
      <span key="a">
        <AdmissionLabel status={p.admission_status} />
        {p.encounters[0]?.ward && ` · ${p.encounters[0].ward}`}
      </span>,
    ],
    ["Assigned clinician", p.assigned_clinician?.full_name ?? "Not assigned"],
  ];
  return (
    <div className="panel-surface mb-5 p-4 sm:p-6">
      <Trail items={trail} />
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <Avatar name={p.full_name} size="lg" />
          <div className="min-w-0">
            {title && <p className="text-sm font-medium text-teal-dark">{title}</p>}
            <h1 className="page-title">{p.full_name}</h1>
            <p className="text-sm text-muted">
              <span className="font-medium text-ink tabular-nums">{p.mrn}</span>, {p.age} years, born {formatDate(p.birth_date)}, {p.sex}
              {p.is_synthetic && ", synthetic patient"}
            </p>
          </div>
        </div>
        {risk && <LatestRisk id={p.id} />}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t pt-4">
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
          <div>
            <dt className="text-xs text-muted">Allergies</dt>
            {p.allergies.length ? (
              <dd className="flex items-center gap-1.5 font-semibold text-high-ink">
                <ShieldAlert className="size-3.5" aria-hidden />
                {p.allergies.map((a) => a.substance).join(", ")}
              </dd>
            ) : (
              <dd className="font-medium">None recorded</dd>
            )}
          </div>
        </dl>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}
