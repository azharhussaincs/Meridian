import { inWindow, predictionWindow } from "@/utils/window";
import { Activity, HeartPulse, MessageSquareText, Pencil } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { RiskHistory } from "@/components/charts";
import { ReviewLabel, RiskCell } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState, PageSkeleton } from "@/components/ui/feedback";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/overlay";
import { Tabs } from "@/components/ui/tabs";
import { DocumentList } from "@/features/documents";
import { PatientForm } from "@/features/PatientForm";
import { PatientHeader } from "@/features/PatientHeader";
import { ReadingList, Readings, VitalTiles } from "@/features/readings";
import { Allergies, Diagnoses, Medications, Timeline } from "@/features/record";
import { VitalsForm } from "@/features/VitalsForm";
import { useAuth } from "@/hooks/useAuth";
import { useAssessments, useDocuments, usePatient, useRunAssessment } from "@/hooks/useData";
import type { AssessmentRow, PatientDetail } from "@/types/api";
import { formatTime } from "@/utils/format";
import { latestByCode, rangeFlag } from "@/utils/readings";

const RiskOverTime = ({ rows, height }: { rows: AssessmentRow[]; height?: number }) => (
  <Panel>
    <PanelHeader title="Risk over time" note="The line is the estimate. The shading is the model range." />
    <div className="p-4">
      <RiskHistory rows={rows} height={height} />
    </div>
  </Panel>
);

function Assessments({ id }: { id: string }) {
  const query = useAssessments(id);
  return (
    <Async query={query}>
      {(rows) =>
        rows.length ? (
          <div className="space-y-5">
            {rows.length > 1 && <RiskOverTime rows={rows} />}
            <Panel>
              <PanelHeader title="All assessments" />
              <TableFrame label="Assessments" stack>
                <thead>
                  <tr>
                    <th scope="col">Data up to</th>
                    <th scope="col">Risk</th>
                    <th scope="col" className="num">
                      NEWS2
                    </th>
                    <th scope="col">Review</th>
                    <th scope="col">Model</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-active>
                      <th scope="row" className="whitespace-nowrap">
                        <Link to={`/assessments/${r.id}`} className="font-medium text-teal-dark hover:underline">
                          {formatTime(r.index_time)}
                          <span className="block text-xs text-muted" title={predictionWindow(r.index_time)}>
                            {inWindow(r.index_time, r.open_encounter) ? "Within window" : "Historical"}
                          </span>
                        </Link>
                      </th>
                      <td data-label="Risk">
                        <RiskCell category={r.category} probability={r.probability} />
                      </td>
                      <td data-label="NEWS2" className="num">
                        {r.news2_total ?? "None"}
                      </td>
                      <td data-label="Review">
                        <ReviewLabel status={r.review_status} />
                      </td>
                      <td data-label="Model" className="text-muted">
                        {r.model_version}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
            </Panel>
          </div>
        ) : (
          <Panel>
            <EmptyState icon={Activity} title="No assessments yet">
              Run an assessment to estimate this patient's risk from the data on record.
            </EmptyState>
          </Panel>
        )
      }
    </Async>
  );
}

function Overview({ p, open }: { p: PatientDetail; open: (tab: string) => void }) {
  const latest = latestByCode(p.labs);
  const abnormal = latest.filter(rangeFlag);
  const history = useAssessments(p.id);
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <VitalTiles rows={p.vitals} />
        <Panel>
          <PanelHeader
            title="Laboratory results outside range"
            note={
              latest.length
                ? `${abnormal.length} of ${latest.length} tests, from the latest result of each. The band is the reference range.`
                : "No laboratory results recorded"
            }
            action={
              latest.length > 0 && (
                <Button variant="ghost" size="sm" onClick={() => open("labs")}>
                  All results
                </Button>
              )
            }
          />
          {abnormal.length ? (
            <ReadingList rows={abnormal} label="Results outside range" plain />
          ) : (
            latest.length > 0 && <p className="p-4 text-sm text-muted">Every latest result is within its reference range.</p>
          )}
        </Panel>
        {(history.data?.length ?? 0) > 1 && <RiskOverTime rows={history.data!} height={200} />}
        <Timeline p={p} limit={8} />
      </div>
      <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-1">
        <Diagnoses p={p} />
        <Medications title="Current medications" items={p.medications.filter((m) => !m.stopped_on)} />
        <Allergies p={p} />
        <DocumentList patientId={p.id} only="notes" limit={4} compact />
      </div>
    </div>
  );
}

function Actions({ p }: { p: PatientDetail }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const run = useRunAssessment();
  const [editing, setEditing] = useState(false);
  const [vitals, setVitals] = useState(false);
  return (
    <>
      {can("patients:write") && (
        <Tooltip label="Edit details">
          <Button variant="ghost" size="icon" aria-label="Edit details" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
          </Button>
        </Tooltip>
      )}
      {can("records:upload") && (
        <Button variant="secondary" onClick={() => setVitals(true)}>
          <HeartPulse aria-hidden />
          Record vitals
        </Button>
      )}
      {can("ai:use") && (
        <Button variant="secondary" asChild>
          <Link to={`/copilot?patient=${p.id}`}>
            <MessageSquareText aria-hidden />
            Ask Copilot
          </Link>
        </Button>
      )}
      {can("assessments:run") && (
        <Button
          loading={run.isPending}
          disabled={!p.vitals.length && !p.labs.length}
          onClick={() => run.mutate(p.id, { onSuccess: (a) => navigate(`/assessments/${a.id}`) })}
        >
          {!run.isPending && <Activity aria-hidden />}
          {run.isPending ? "Running assessment…" : "Run assessment"}
        </Button>
      )}
      <PatientForm patient={p} open={editing} onOpenChange={setEditing} />
      <VitalsForm patientId={p.id} open={vitals} onOpenChange={setVitals} />
    </>
  );
}

function Profile({ p }: { p: PatientDetail }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const search = typeof state?.registry === "string" && state.registry.startsWith("?") ? state.registry : "";
  const documents = useDocuments(p.id);
  const assessments = useAssessments(p.id);
  const open = (tab: string) => setParams({ tab }, { replace: true, state });
  return (
    <>
      <PatientHeader p={p} trail={[{ label: "Patient Registry", to: "/patients" + search }, { label: p.full_name }]} actions={<Actions p={p} />} />
      <Tabs
        label="Record sections"
        value={params.get("tab") ?? "overview"}
        onChange={open}
        tabs={[
          { id: "overview", label: "Clinical overview", content: <Overview p={p} open={open} /> },
          { id: "vitals", label: "Vital signs", content: <Readings rows={p.vitals} label="Vital signs" /> },
          { id: "labs", label: "Laboratory", content: <Readings rows={p.labs} label="Laboratory results" /> },
          {
            id: "history",
            label: "Medical history",
            count: p.encounters.length + p.diagnoses.length,
            content: (
              <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
                <Timeline p={p} />
                <Diagnoses p={p} />
              </div>
            ),
          },
          {
            id: "medications",
            label: "Medications and allergies",
            count: p.medications.length + p.allergies.length,
            content: (
              <div className="grid items-start gap-5 xl:grid-cols-2">
                <Medications items={p.medications} />
                <Allergies p={p} />
              </div>
            ),
          },
          {
            id: "documents",
            label: "Notes and documents",
            count: documents.data?.length,
            content: (
              <div className="grid items-start gap-5 xl:grid-cols-2">
                <DocumentList patientId={p.id} only="notes" />
                <DocumentList patientId={p.id} only="other" />
              </div>
            ),
          },
          { id: "assessments", label: "Risk assessments", count: assessments.data?.length, content: <Assessments id={p.id} /> },
        ]}
      />
    </>
  );
}

export default function PatientProfile() {
  const { id } = useParams();
  const query = usePatient(id);
  return (
    <Async query={query} skeleton={<PageSkeleton />}>
      {(p) => <Profile key={p.id} p={p} />}
    </Async>
  );
}
