import { MessageSquareText, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { RiskHistory } from "@/components/charts";
import { PriorityLabel, RiskBadge } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, PageSkeleton } from "@/components/ui/feedback";
import type { Crumb } from "@/components/ui/page";
import { Facts, Panel, PanelHeader } from "@/components/ui/panel";
import { CitedText, PlainList } from "@/features/evidence";
import { PatientHeader } from "@/features/PatientHeader";
import { ReadingList } from "@/features/readings";
import { useAuth } from "@/hooks/useAuth";
import { useAssessments, usePatient } from "@/hooks/useData";
import type { Assessment, PatientDetail } from "@/types/api";
import { cn, formatTime, percent, sentence } from "@/utils/format";
import { latestByCode, rangeFlag } from "@/utils/readings";
import { Contributions } from "./Contributions";
import { Estimate } from "./Estimate";
import { AuditHistory, Review } from "./Review";
import { Summary } from "./Summary";

function Uncertainty({ a }: { a: Assessment }) {
  const none = !a.uncertainty_notes.length && !a.missing_information.length;
  const recorded = a.contributions.filter((c) => c.observed).length;
  return (
    <Panel>
      <PanelHeader title="Uncertainty and limitations" note="Reasons to be careful with this result" />
      <div className="space-y-4 p-4 text-sm">
        <Facts
          items={[
            ["Model range", `${percent(a.interval_low)} to ${percent(a.interval_high)}`],
            ["Inputs recorded", `${recorded} of ${a.contributions.length}`],
          ]}
        />
        <PlainList title="Specific to this patient" items={a.uncertainty_notes} />
        <PlainList title="Missing or old information" items={a.missing_information} />
        {none && <p className="text-muted">No specific warnings. The model still sees only what was recorded.</p>}
        <PlainList
          title="Always true of this model"
          items={[
            "Trained and tested on simulated patients only, never clinically validated.",
            "Associations are not causes.",
            "It does not read notes. Findings written only in text are not in the estimate.",
          ]}
        />
      </div>
    </Panel>
  );
}

function History({ a }: { a: Assessment }) {
  const { data } = useAssessments(a.patient_id);
  if (!data || data.length < 2) return null;
  return (
    <Panel>
      <PanelHeader title="Risk over time" note="This patient's saved assessments" />
      <div className="px-3 pt-3">
        <RiskHistory rows={data} thresholds={a.model.thresholds} height={170} />
      </div>
      <ul className="mt-2 max-h-52 divide-y overflow-y-auto border-t text-sm">
        {data.map((r) => (
          <li key={r.id}>
            <Link
              to={`/assessments/${r.id}`}
              aria-current={r.id === a.id ? "page" : undefined}
              className={cn("flex items-center gap-3 px-4 py-2 transition-colors -outline-offset-2 hover:bg-canvas", r.id === a.id && "bg-teal-wash")}
            >
              <span className="flex-1">{formatTime(r.index_time)}</span>
              <span className="tabular-nums">{percent(r.probability)}</span>
              <RiskBadge category={r.category} />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Measurements known at the time of the assessment that lie outside their reference range. */
function Observations({ a, p }: { a: Assessment; p: PatientDetail }) {
  const known = [...latestByCode(p.vitals.filter((r) => r.observed_at <= a.index_time)), ...latestByCode(p.labs.filter((r) => r.observed_at <= a.index_time))];
  const abnormal = known.filter(rangeFlag);
  if (!known.length) return null;
  return (
    <Panel>
      <PanelHeader title="Important observations" note={`${abnormal.length} of ${known.length} measurements were outside their reference range when this was run`} />
      {abnormal.length ? (
        <ReadingList rows={abnormal} label="Observations outside range" plain />
      ) : (
        <p className="p-4 text-sm text-muted">Every measurement was within its reference range.</p>
      )}
    </Panel>
  );
}

/** One assessment as a report: the estimate, why, the evidence, its limits and the clinician's decision. */
export function AssessmentReport({
  assessment: a,
  trail,
  before,
  actions,
  embedded,
}: {
  embedded?: boolean;
  assessment: Assessment;
  trail: Crumb[];
  before?: ReactNode;
  actions?: ReactNode;
}) {
  const { can } = useAuth();
  const patient = usePatient(a.patient_id);
  return (
    <Async query={patient} skeleton={<PageSkeleton />}>
      {(p) => (
        <>
          {!embedded && (
            <PatientHeader
              p={p}
              trail={trail}
              title="ICU transfer risk assessment"
              risk={false}
              actions={
                <>
                  {can("ai:use") && (
                    <Button variant="secondary" asChild>
                      <Link to={`/copilot?patient=${a.patient_id}`}>
                        <MessageSquareText aria-hidden />
                        Ask AI Copilot
                      </Link>
                    </Button>
                  )}
                  <Button variant="secondary" asChild>
                    <Link to={`/patients/${a.patient_id}`}>
                      <UserRound aria-hidden />
                      Clinical workspace
                    </Link>
                  </Button>
                  {actions}
                </>
              }
            />
          )}
          {before}
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_23rem]">
            <div className="min-w-0 space-y-5">
              <Estimate a={a} />
              <Panel>
                <PanelHeader
                  title="Why the model gave this estimate"
                  note="Recorded values that moved it up or down. These are learned associations, not causes."
                  help={`SHAP values: how much each recorded value moved this patient's estimate away from the model's average, in ${a.contribution_unit}. Longer bars moved it more.`}
                />
                <div className="p-4">
                  <Contributions items={a.contributions} />
                </div>
              </Panel>
              <Observations a={a} p={p} />
              <Panel>
                <PanelHeader title="Record evidence" note="Entries behind the strongest factors, taken from the record as written" />
                <div className="p-4">
                  {a.evidence.length ? (
                    <CitedText groups={[]} evidence={a.evidence} patientId={a.patient_id} sourcesTitle="Records used" />
                  ) : (
                    <p className="text-sm text-muted">No supporting entries were found.</p>
                  )}
                </div>
              </Panel>
              <Summary key={a.id} assessment={a} />
            </div>
            <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-1">
              <Panel>
                <PanelHeader title="Clinical review" action={<PriorityLabel priority={a.review_priority} />} />
                <div className="border-b p-4">
                  <PlainList title="Why it has this priority" items={a.priority_reasons} />
                </div>
                <Review a={a} />
              </Panel>
              <Uncertainty a={a} />
              <History a={a} />
              <Panel>
                <PanelHeader title="Model and audit history" />
                <div className="p-4">
                  <Facts
                    items={[
                      ["Model version", a.model.version],
                      ["Method", sentence(a.model.algorithm)],
                      ["Predicts", "Unplanned ICU transfer within 48 hours"],
                      ["Run", formatTime(a.created_at)],
                      ["Run by", a.created_by ?? "Demonstration data setup"],
                    ]}
                  />
                </div>
                <AuditHistory id={a.id} />
              </Panel>
            </div>
          </div>
        </>
      )}
    </Async>
  );
}
