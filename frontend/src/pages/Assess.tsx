import { inWindow } from "@/utils/window";
import { ArrowRight, CircleCheck, FileCheck2, HeartPulse, ClipboardList, ChevronRight, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Avatar, RiskBadge } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState, LoadingRows, Notice, PageSkeleton } from "@/components/ui/feedback";
import { PageHeader } from "@/components/ui/page";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { AssessmentReport } from "@/features/assessment";
import { PatientPicker } from "@/features/PatientPicker";
import { AllergyNote, CurrentRisk, PersonFacts } from "@/features/PatientSummary";
import { ReadingList } from "@/features/readings";
import { VitalsForm } from "@/features/VitalsForm";
import { useAuth } from "@/hooks/useAuth";
import { useAssessment, useDashboard, useDocuments, usePatient, useRunAssessment } from "@/hooks/useData";
import type { PatientDetail } from "@/types/api";
import { cn, formatTime, formatRelative, percent, sentence } from "@/utils/format";
import { latestByCode, rangeFlag } from "@/utils/readings";

/** Where the clinician is in the two stages of the workflow. */
function Stages({ stage, onBack }: { stage: 1 | 2; onBack?: () => void }) {
  const first = (
    <>
      <span className="flex size-7 items-center justify-center rounded-full bg-teal text-white">
        {stage === 1 ? 1 : <CircleCheck className="size-4" aria-hidden />}
      </span>{" "}
      Select patient
    </>
  );
  return (
    <ol className={cn("flex flex-wrap items-center gap-3 text-sm font-semibold", stage === 2 && "mb-5")} aria-label="Assessment stages">
      <li aria-current={stage === 1 ? "step" : undefined} className="text-teal-dark">
        {stage === 2 ? (
          <button type="button" onClick={onBack} className="flex items-center gap-2 hover:underline">
            {first}
          </button>
        ) : (
          <span className="flex items-center gap-2">{first}</span>
        )}
      </li>
      <li aria-current={stage === 2 ? "step" : undefined} className={cn("flex items-center gap-2", stage === 1 ? "text-muted" : "text-teal-dark")}>
        <ChevronRight aria-hidden className="mr-1 size-4 text-muted" />
        <span className={cn("flex size-7 items-center justify-center rounded-full", stage === 2 ? "bg-teal text-white" : "border bg-surface")}>2</span>
        Assess and review
      </li>
    </ol>
  );
}

/** Existing reports are distinct from selecting a patient to run a new assessment. */
function RecentReports() {
  const dashboard = useDashboard();
  return (
    <div className="space-y-5">
      <Panel className="flex items-start gap-4 p-5 sm:p-6">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-teal-wash text-teal">
          <HeartPulse aria-hidden />
        </div>
        <div>
          <h2 className="text-xl font-semibold tracking-tight">New assessment</h2>
          <p className="mt-1.5 max-w-[60ch] text-sm leading-relaxed text-muted">
            Check the record and run an estimate. Inspect the contributing factors and source evidence, then save your review.
          </p>
        </div>
      </Panel>
      <Panel>
        <PanelHeader title="Recent assessments" note="Open a saved report to review the estimate and its evidence." />
        <Async query={dashboard}>
          {(d) =>
            d.recent_assessments.length ? (
              <ul className="divide-y">
                {d.recent_assessments.slice(0, 5).map((a) => (
                  <li key={a.assessment_id}>
                    <Link
                      to={`/assessments/${a.assessment_id}`}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 text-sm transition-colors -outline-offset-2 hover:bg-canvas"
                    >
                      <span className="flex min-w-36 flex-1 items-center gap-3">
                        <Avatar name={a.patient_name} />
                        <span>
                          <strong className="block font-semibold">{a.patient_name}</strong>
                          <span className="text-xs text-muted">{a.mrn}{!inWindow(a.index_time, a.open_encounter) && " · Historical"}</span>
                        </span>
                      </span>
                      <span className="min-w-24 text-muted max-xl:hidden">{sentence(formatRelative(a.index_time))}</span>
                      <span className="flex items-center gap-2 font-medium tabular-nums">
                        {percent(a.probability)}{" "}
                        <span className="w-26">
                          <RiskBadge category={a.category} />
                        </span>
                      </span>
                      <ChevronRight className="size-4 text-teal" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={ClipboardList} title="No saved assessments" />
            )
          }
        </Async>
      </Panel>
    </div>
  );
}

const Check = ({ ok, children }: { ok: boolean; children: ReactNode }) => {
  const Icon = ok ? CircleCheck : TriangleAlert;
  return (
    <li className="flex items-start gap-2">
      <Icon className={cn("mt-0.5 size-4 shrink-0", ok ? "text-low" : "text-moderate")} aria-hidden />
      <span>{children}</span>
    </li>
  );
};

/** The chosen patient, what the record offers the model, and the last result. */
function Preview({ p, onResult, onClear }: { p: PatientDetail; onResult: (id: string) => void; onClear: () => void }) {
  const { can } = useAuth();
  const run = useRunAssessment();
  const documents = useDocuments(p.id);
  const [vitals, setVitals] = useState(false);
  const previous = useAssessment(p.last_assessment_id ?? "");
  const [signs, labs] = [latestByCode(p.vitals), latestByCode(p.labs)];
  const newest = (rows: { observed_at: string }[]) =>
    rows
      .map((r) => r.observed_at)
      .sort()
      .at(-1);
  const [signAt, labAt] = [newest(signs), newest(labs)];
  const abnormal = [...signs, ...labs].filter(rangeFlag);
  return (
    <div className="space-y-5">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3.5">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{p.full_name}</h2>
            <p className="text-sm text-muted">
              <span className="tabular-nums">{p.mrn}</span>, {p.age} years, {p.sex}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={onClear}>
              Change patient
            </Button>
            <Button variant="secondary" asChild>
              <Link to={`/patients/${p.id}`}>Open record</Link>
            </Button>
          </div>
        </div>
        <div className="grid gap-5 p-4 md:grid-cols-2">
          <div className="space-y-3">
            <PersonFacts p={p} />
            <AllergyNote p={p} />
          </div>
          <div>
            <h3 className="mb-1.5 text-sm font-semibold">Last saved assessment</h3>
            <CurrentRisk id={p.id} />
          </div>
        </div>
        <div className="border-t bg-canvas p-4">
          <h3 className="text-sm font-semibold">Data available to the assessment</h3>
          <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
            <Check ok={signs.length > 0}>{signAt ? `${signs.length} vital signs, latest ${formatTime(signAt)}` : "No vital signs recorded"}</Check>
            <Check ok={labs.length > 0}>{labAt ? `${labs.length} laboratory tests, latest ${formatTime(labAt)}` : "No laboratory results recorded"}</Check>
            <Check ok={p.diagnoses.length > 0}>{p.diagnoses.length ? `${p.diagnoses.length} coded diagnoses` : "No coded diagnoses"}</Check>
            <Check ok={!!documents.data?.length}>{documents.data?.length ?? 0} notes and documents, used for evidence and not for the estimate</Check>
          </ul>
          {!signAt && !labAt && (
            <Notice tone="warning" className="mt-3">
              Record vital signs or upload laboratory results before running an assessment.
            </Notice>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              className="h-10 px-5"
              loading={run.isPending}
              disabled={!signAt && !labAt}
              onClick={() => run.mutate(p.id, { onSuccess: (a) => onResult(a.id) })}
            >
              {run.isPending ? "Running the model" : "Run assessment"}
              {!run.isPending && <ArrowRight aria-hidden />}
            </Button>
            {can("records:upload") && (
              <Button variant="secondary" className="h-10" onClick={() => setVitals(true)}>
                <HeartPulse aria-hidden />
                Record vital signs
              </Button>
            )}
          </div>
        </div>
      </Panel>
      {p.last_assessment_id && (
        <Async query={previous}>
          {(a) => (
            <AssessmentReport
              key={a.id}
              embedded
              assessment={a}
              trail={[]}
              before={
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-semibold">Latest saved report</h2>
                  <Link className="text-sm font-semibold text-teal-dark hover:underline" to={`/assessments/${a.id}`}>
                    Open report
                  </Link>
                </div>
              }
            />
          )}
        </Async>
      )}
      {!p.last_assessment_id && abnormal.length > 0 && (
        <Panel>
          <PanelHeader title="Latest results outside range" note={`${abnormal.length} of ${signs.length + labs.length} latest measurements`} />
          <ReadingList rows={abnormal} label="Latest results outside range" plain />
        </Panel>
      )}
      <VitalsForm patientId={p.id} open={vitals} onOpenChange={setVitals} />
    </div>
  );
}

function Selection({ id, onPick, onResult }: { id?: string; onPick: (id?: string) => void; onResult: (patient: string, id: string) => void }) {
  const patient = usePatient(id);
  return (
    <>
      <PageHeader title="Risk Assessment" note="Estimate 48-hour ICU transfer risk and record your clinical review." actions={!id && <Stages stage={1} />} />
      <div className={cn(!id && "grid items-start gap-5 lg:grid-cols-[minmax(20rem,36%)_minmax(0,1fr)]")}>
        {!id && (
          <PatientPicker
            onPick={onPick}
            className="h-[calc(100dvh-var(--spacing-topbar)-10rem)] min-h-[26rem] max-lg:max-h-[28rem] lg:sticky lg:top-[calc(var(--spacing-topbar)+1rem)]"
          />
        )}
        {id ? (
          <Async
            query={patient}
            skeleton={
              <Panel>
                <LoadingRows />
              </Panel>
            }
          >
            {(p) => <Preview key={p.id} p={p} onResult={(r) => onResult(p.id, r)} onClear={() => onPick()} />}
          </Async>
        ) : (
          <RecentReports />
        )}
      </div>
    </>
  );
}

function Result({ id, onBack }: { id: string; onBack: () => void }) {
  const query = useAssessment(id);
  return (
    <Async query={query} skeleton={<PageSkeleton label="Loading the assessment" />}>
      {(a) => (
        <AssessmentReport
          key={a.id}
          assessment={a}
          trail={[{ label: "Risk Assessment", to: "/assess" }, { label: a.patient_name }]}
          before={<Stages stage={2} onBack={onBack} />}
          actions={
            <Button variant="secondary" asChild>
              <Link to={`/assessments/${a.id}`}>
                <FileCheck2 aria-hidden />
                Link to this report
              </Link>
            </Button>
          }
        />
      )}
    </Async>
  );
}

export default function Assess() {
  const [params, setParams] = useSearchParams();
  const patient = params.get("patient") ?? undefined;
  const result = params.get("result");
  if (patient && result) return <Result id={result} onBack={() => setParams({ patient })} />;
  return <Selection id={patient} onPick={(id) => setParams(id ? { patient: id } : {})} onResult={(p, r) => setParams({ patient: p, result: r })} />;
}
