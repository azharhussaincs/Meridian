import { inWindow, predictionWindow } from "@/utils/window";
import { ChevronRight, ShieldAlert } from "lucide-react";
import { Link } from "react-router";
import { AdmissionLabel, RiskBadge, ReviewLabel } from "@/components/risk";
import { Facts } from "@/components/ui/panel";
import { useAssessments } from "@/hooks/useData";
import type { PatientDetail } from "@/types/api";
import { formatDate, formatRelative, percent } from "@/utils/format";

/** Allergies are always stated, also when none are recorded, because an empty list is not proof of none. */
export function AllergyNote({ p }: { p: PatientDetail }) {
  if (!p.allergies.length) return <p className="text-sm text-muted">No allergies recorded. Confirm with the patient.</p>;
  return (
    <div className="flex items-start gap-2.5 rounded-md border border-high/25 bg-high-wash px-3 py-2 text-sm text-high-ink">
      <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        <span className="font-semibold">{p.allergies.length === 1 ? "Allergy" : "Allergies"}: </span>
        {p.allergies.map((a) => a.substance).join(", ")}
      </p>
    </div>
  );
}

export function CurrentRisk({ id }: { id: string }) {
  const { data, isPending } = useAssessments(id);
  const latest = data?.[0];
  if (isPending) return <div className="h-20" />;
  if (!latest)
    return (
      <p>
        <RiskBadge category={null} />
      </p>
    );
  return (
    <Link to={`/assessments/${latest.id}`} className="group block rounded-md border p-3 transition-colors hover:border-line-strong">
      <span className="flex items-center justify-between gap-2 text-xs text-muted">
        {inWindow(latest.index_time, latest.open_encounter) ? "ICU transfer within 48 hours" : "Historical · ICU transfer"}
        <ChevronRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </span>
      <span className="mt-1 flex items-center gap-2.5">
        <span className="text-2xl font-semibold tracking-tight">{percent(latest.probability)}</span>
        <RiskBadge category={latest.category} />
      </span>
      <span className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted">
        <span>
          Range {percent(latest.interval_low, 0)} to {percent(latest.interval_high, 0)}
        </span>
        <span>NEWS2 {latest.news2_total ?? "not available"}</span>
      </span>
      <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 border-t pt-2 text-xs text-muted">
        <ReviewLabel status={latest.review_status} />
        <span title={formatRelative(latest.index_time)}>{predictionWindow(latest.index_time)}</span>
      </span>
    </Link>
  );
}

export const PersonFacts = ({ p }: { p: PatientDetail }) => (
  <Facts
    items={[
      ["Primary diagnosis", p.primary_diagnosis ?? "Not recorded"],
      ["Encounter", p.encounters[0] ? `${p.encounters[0].ward || p.encounters[0].kind} · ${formatDate(p.encounters[0].admitted_at)}` : "None recorded"],
      ["Status", <AdmissionLabel key="s" status={p.admission_status} />],
      ["Clinician", p.assigned_clinician?.full_name ?? "Not assigned"],
      ["Born", formatDate(p.birth_date)],
    ]}
  />
);
