import { predictionWindow, inWindow } from "@/utils/window";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  Bell,
  BrainCircuit,
  ChartNoAxesGantt,
  ChevronDown,
  ClipboardCheck,
  ClipboardClock,
  FileCheck2,
  FileSearch,
  Library,
  Plus,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  Users,
} from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Distribution } from "@/components/charts";
import { Avatar, PriorityLabel, ReviewLabel, RiskBadge, RiskCell } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState, PageSkeleton } from "@/components/ui/feedback";
import { PageHeader } from "@/components/ui/page";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import { TrendPanel } from "@/features/trend";
import { useAuth } from "@/hooks/useAuth";
import { useAiStatus, useDashboard } from "@/hooks/useData";
import { AlertRow } from "@/layouts/TopBar";
import type { AssessmentBrief, Dashboard as Data } from "@/types/api";
import { cn, formatClock, formatRelative, formatTime, percent, reading, sentence } from "@/utils/format";

function Masthead({ d, refreshing, onRefresh }: { d?: Data; refreshing: boolean; onRefresh: () => void }) {
  const { can } = useAuth();
  return (
    <PageHeader
      title="Clinical Risk Overview"
      trail={[{ label: "Clinical Dashboard" }]}
      note="Review electronic medical records, estimate unplanned ICU transfer risk within 48 hours, and inspect the evidence behind each assessment."
      actions={
        <>
          <Button variant="ghost" onClick={onRefresh} disabled={refreshing} aria-label="Refresh now" className="gap-2 px-2 font-medium">
            <RefreshCw className={cn(refreshing && "animate-spin")} aria-hidden />
            {d ? `Updated ${formatClock(d.generated_at)}` : "Updating"}
          </Button>
          {can("assessments:run") && (
            <Button asChild>
              <Link to="/assess">
                <Plus aria-hidden />
                Start assessment
              </Link>
            </Button>
          )}
        </>
      }
    />
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  note,
  to,
  color,
  featured,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  note: ReactNode;
  to?: string;
  color: string;
  featured?: boolean;
}) {
  return (
    <div
      className={cn(
        "panel-surface relative isolate flex flex-col gap-1 overflow-hidden p-3 sm:px-5 sm:py-4",
        featured && "border-transparent bg-linear-to-br from-[#083a48] to-[#006b6a] text-white",
        to && "transition-colors hover:border-teal/45",
      )}
    >
      {featured && (
        <svg viewBox="0 0 180 102" className="pointer-events-none absolute right-0 bottom-0 -z-10 h-24 text-cyan/35 max-md:opacity-45" aria-hidden>
          {Array.from({ length: 21 }, (_, i) => (
            <path key={i} d={`M0 ${110 + i} C84 ${30 + i * 5} 93 ${129 - i * 4} 185 ${12 + i * 3}`} fill="none" stroke="currentColor" strokeWidth=".75" />
          ))}
        </svg>
      )}
      <dt className={cn("flex items-center justify-between gap-1 text-xs font-medium sm:min-h-10 sm:text-sm", featured ? "text-white" : "text-muted")}>
        {to ? (
          <Link to={to} className="after:absolute after:inset-0">
            {label}
          </Link>
        ) : (
          label
        )}
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-[11px] max-sm:hidden", color)}>
          <Icon className="size-5" strokeWidth={1.9} aria-hidden />
        </span>
      </dt>
      <dd className="text-[clamp(1.875rem,1.5rem+.7vw,2.125rem)] leading-tight font-semibold tracking-tighter tabular-nums">{value.toLocaleString()}</dd>
      <dd className={cn("text-xs", featured ? "text-white/90" : "text-muted")}>{note}</dd>
    </div>
  );
}

function Kpis({ d, clinical }: { d: Data; clinical: boolean }) {
  const { high, moderate, low } = d.risk_distribution;
  const assessed = high + moderate + low;
  const { completed, reviewed } = d.assessments;
  const admitted = `${d.inpatients} currently admitted`;
  return (
    <dl className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:gap-5">
      <Kpi
        featured
        icon={Users}
        label="All monitored patients"
        value={d.total_patients}
        color="bg-white/15 text-white"
        to={clinical ? "/patients" : undefined}
        note={
          clinical ? (
            <Link className="relative hover:underline" to="/patients?status=inpatient">
              {admitted}
            </Link>
          ) : (
            admitted
          )
        }
      />
      <Kpi
        icon={TriangleAlert}
        label="High risk"
        value={high}
        color="bg-high-wash text-high-ink"
        to={clinical ? "/patients?category=high" : undefined}
        note={
          assessed ? (
            <>
              <span className="font-semibold text-high-ink">{percent(high / assessed)}</span> of {assessed} assessed
            </>
          ) : (
            "No assessments yet"
          )
        }
      />
      <Kpi
        icon={ClipboardClock}
        label="Awaiting review"
        value={d.needs_review}
        color="bg-moderate-wash text-[#ae6704]"
        note={`Of ${d.active_assessed} active results`}
      />
      <Kpi icon={FileCheck2} label="Assessments" value={completed} color="bg-[#eaeaff] text-[#5e59c1]" note={`${reviewed} reviewed by a clinician`} />
    </dl>
  );
}

function QueueRow({ a }: { a: AssessmentBrief }) {
  const [expanded, setExpanded] = useState(false);
  const detailId = `observations-${a.assessment_id}`;
  return (
    <Fragment>
      <tr data-active>
        <th scope="row">
          <span className="flex items-center gap-3">
            <Avatar name={a.patient_name} />
            <span className="min-w-0">
              <Link to={`/patients/${a.patient_id}`} className="font-semibold hover:text-teal-dark hover:underline">
                {a.patient_name}
              </Link>
              <span className="block text-xs text-muted tabular-nums">
                {a.mrn} · {a.ward || "Inpatient"}
              </span>
              <span className="block text-xs text-muted @min-[53rem]/table:hidden">{a.primary_diagnosis}</span>
            </span>
          </span>
        </th>
        <td className="text-muted @max-[53rem]/table:hidden!">{a.primary_diagnosis ?? "Not recorded"}</td>
        <td data-label="48 h risk">
          <span className="inline-flex items-center gap-2">
            <span className="min-w-12 font-semibold tabular-nums">{percent(a.probability)}</span>
            <RiskBadge category={a.category} />
          </span>
        </td>
        <td data-label="Priority">
          <span className="block">
            <PriorityLabel compact priority={a.review_priority} /> <span className="block text-xs text-muted">Pending</span>
            <span className="block text-xs text-muted @min-[62rem]/table:hidden" title={formatTime(a.index_time)}>
              {sentence(formatRelative(a.index_time))}
            </span>
          </span>
        </td>
        <td className="whitespace-nowrap text-muted @max-[62rem]/table:hidden!" title={formatTime(a.index_time)}>
          {sentence(formatRelative(a.index_time))}
        </td>
        <td className="num @max-[40rem]/table:justify-end!">
          <span className="inline-flex items-center gap-1">
            <Button asChild size="sm" variant="ghost" className="text-teal-dark hover:bg-teal-wash">
              <Link to={`/assessments/${a.assessment_id}`} aria-label={`Open assessment for ${a.patient_name}`}>
                Open assessment
              </Link>
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-expanded={expanded}
              aria-controls={detailId}
              aria-label={`Risk factors for ${a.patient_name}`}
              onClick={() => setExpanded(!expanded)}
            >
              <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} aria-hidden />
            </Button>
          </span>
        </td>
      </tr>
      <tr hidden={!expanded} id={detailId}>
        <td colSpan={6} className="bg-canvas text-left!">
          <div>
            <p className="text-xs font-semibold">Observations raising the estimate</p>
            <p className="my-2 text-xs text-muted">
              Inpatient · Window {predictionWindow(a.index_time)} · Run {formatTime(a.created_at)}
            </p>
            {a.factors.length ? (
              <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
                {a.factors.map((f) => (
                  <li key={f.label} className="text-muted">
                    {f.label} {f.value !== null && <span className="font-medium text-ink tabular-nums">{reading(f.value, f.unit ?? "")}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">None recorded</p>
            )}
          </div>
        </td>
      </tr>
    </Fragment>
  );
}

function ReviewQueue({ rows, total }: { rows: AssessmentBrief[]; total: number }) {
  const [more, setMore] = useState(false);
  const visible = more ? rows : rows.slice(0, 6);
  return (
    <Panel>
      <PanelHeader
        title="Priority review queue"
        note={
          total > visible.length
            ? `Top ${visible.length} of ${total} inpatients · above routine priority`
            : "Open admissions · active windows · above routine priority"
        }
        help="Sorted by review priority, then by probability. Priority depends on risk category, NEWS2 and data completeness. Expand a row to see associated observations. These do not establish cause."
        action={
          <Link to="/patients" className="inline-flex items-center gap-2 py-1 text-sm font-semibold text-teal-dark hover:underline">
            View registry <ArrowRight className="size-4" aria-hidden />
          </Link>
        }
      />
      {rows.length ? (
        <>
          <TableFrame label="Priority clinical review queue" stack className="queue">
            <thead>
              <tr>
                <th scope="col">Patient</th>
                <th scope="col" className="@max-[53rem]/table:hidden">
                  Primary diagnosis
                </th>
                <th scope="col">48 h risk</th>
                <th scope="col">Priority</th>
                <th scope="col" className="@max-[62rem]/table:hidden">
                  Last assessed
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a) => (
                <QueueRow key={a.assessment_id} a={a} />
              ))}
            </tbody>
          </TableFrame>
          {rows.length > 6 && (
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="flex min-h-12 w-full items-center justify-center gap-2 text-sm font-medium text-teal-dark -outline-offset-2 transition-colors hover:bg-canvas"
            >
              {more ? "Show fewer patients" : `Show ${rows.length - 6} more patients`}
              <ChevronDown className={cn("size-4", more && "rotate-180")} aria-hidden />
            </button>
          )}
        </>
      ) : (
        <EmptyState icon={ClipboardCheck} title="Nothing waiting for review">
          New assessments above routine priority will appear here.
        </EmptyState>
      )}
    </Panel>
  );
}

const Alerts = ({ d }: { d: Data }) => (
  <Panel>
    <PanelHeader title="Clinical alerts" help="Alerts are raised for high-risk assessments. Acknowledging an alert leaves the assessment review open." />
    {d.alerts.length ? (
      <ul className="divide-y">
        {d.alerts.slice(0, 4).map((a) => (
          <AlertRow key={a.id} alert={a} compact />
        ))}
      </ul>
    ) : (
      <EmptyState icon={Bell} title="No open alerts">
        Acknowledged alerts leave this list.
      </EmptyState>
    )}
  </Panel>
);

const Recent = ({ rows }: { rows: AssessmentBrief[] }) => (
  <Panel>
    <PanelHeader title="Recent assessments" note="Latest results, ordered by assessment time." />
    {rows.length ? (
      <TableFrame label="Recent assessments" stack>
        <thead>
          <tr>
            <th scope="col">Patient</th>
            <th scope="col">Risk within 48 h</th>
            <th scope="col">Data up to</th>
            <th scope="col">Clinician review</th>
            <th scope="col">
              <span className="sr-only">Report</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 6).map((a) => (
            <tr key={a.assessment_id} data-active>
              <th scope="row">
                <Link to={`/patients/${a.patient_id}`} className="font-medium hover:text-teal-dark hover:underline">
                  {a.patient_name}
                </Link>{" "}
                <span className="text-xs text-muted tabular-nums">{a.mrn}</span>
              </th>
              <td data-label="Risk within 48 h">
                <RiskCell category={a.category} probability={a.probability} />
              </td>
              <td data-label="Data up to" className="whitespace-nowrap">
                {formatTime(a.index_time)}
                <span className="block text-xs text-muted">{inWindow(a.index_time, a.open_encounter) ? "Within window" : "Historical"}</span>
              </td>
              <td data-label="Clinician review">
                <ReviewLabel status={a.review_status} />
              </td>
              <td className="num whitespace-nowrap">
                <Link to={`/assessments/${a.assessment_id}`} className="font-medium text-teal-dark hover:underline" aria-label={`Open report for ${a.patient_name}`}>
                  Open report
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
    ) : (
      <EmptyState title="No assessments yet" />
    )}
  </Panel>
);

function Intelligence({ d }: { d: Data }) {
  const { can } = useAuth();
  const ai = useAiStatus(can("ai:use"));
  const parts: { icon: LucideIcon; name: string; text: string; to?: string; link?: string }[] = [
    {
      icon: BrainCircuit,
      name: "Risk model",
      text: d.model ? `${sentence(d.model.algorithm)} · ${d.model.version}. This model calculates the risk estimate.` : "No model is active.",
      to: can("models:read") ? "/models" : undefined,
      link: "See how it performs",
    },
    {
      icon: ChartNoAxesGantt,
      name: "Explainable AI",
      text: "SHAP values show how far each recorded value moved a patient's estimate up or down.",
      to: can("models:read") ? "/models?tab=drivers" : undefined,
      link: "See the main drivers",
    },
    {
      icon: Library,
      name: "Patient-specific retrieval",
      text: "Each question searches one patient's record only, across structured data and documents.",
      to: can("ai:use") ? "/copilot" : undefined,
      link: "Ask about a record",
    },
    {
      icon: Sparkles,
      name: "Generative AI",
      text: !ai.data
        ? "Writes explanations from retrieved evidence. It never sees or sets the probability."
        : ai.data.generative
          ? `${ai.data.model} writes explanations, ${ai.data.external ? "at an external provider" : "running on this server"}. It never sets the probability.`
          : "No language model is connected, so record excerpts are shown instead.",
    },
    {
      icon: FileSearch,
      name: "Clinical evidence",
      text: "Statements cite their source entries. A statement its source does not support is removed.",
    },
  ];
  return (
    <Panel>
      <PanelHeader title="Platform intelligence" note="How an estimate becomes something a clinician can check" />
      <ol className="-mt-px -ml-px grid sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {parts.map(({ icon: Icon, name, text, to, link }) => (
          <li key={name} className="border-t border-l p-4">
            <h3 className="flex items-center gap-2 font-semibold">
              <Icon className="size-4.5 shrink-0 text-teal" aria-hidden />
              {name}
            </h3>
            <p className="mt-1.5 text-sm text-muted">{text}</p>
            {to && (
              <Link to={to} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-teal-dark hover:underline">
                {link}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            )}
          </li>
        ))}
        <li className="border-t border-l bg-teal-wash/60 p-4 2xl:hidden">
          <h3 className="flex items-center gap-2 font-semibold">
            <ClipboardCheck className="size-4.5 shrink-0 text-teal" aria-hidden />
            Clinician decision
          </h3>
          <p className="mt-1.5 text-sm text-muted">A clinician agrees, disagrees or asks for more information. The decision and its reason are kept.</p>
        </li>
      </ol>
    </Panel>
  );
}

export default function Dashboard() {
  const query = useDashboard();
  const { can } = useAuth();
  const clinical = can("patients:read");
  const trend = (d: Data) => <TrendPanel rows={d.risk_trend} note="Patients assessed each day over the last 14 days, by risk category" height={224} />;
  const distribution = (d: Data) => (
    <Panel>
      <PanelHeader
        title="Risk distribution"
        help="Each patient counts once, using their latest assessment. Fixed probability thresholds determine the categories."
      />
      <div className="p-5">
        <Distribution data={d.risk_distribution} linked={clinical} />
      </div>
    </Panel>
  );
  return (
    <>
      <Masthead d={query.data} refreshing={query.isFetching} onRefresh={() => void query.refetch()} />
      <Async
        query={query}
        skeleton={
          <div className="pt-5">
            <PageSkeleton />
          </div>
        }
      >
        {(d) => (
          <>
            <Kpis d={d} clinical={clinical} />
            <div className="space-y-5">
              <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2.2fr)_minmax(20rem,1fr)]">
                {clinical ? (
                  <>
                    <div className="space-y-5">
                      <ReviewQueue rows={d.review_queue} total={d.needs_review} />
                      {trend(d)}
                    </div>
                    <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-1">
                      {distribution(d)}
                      <Panel>
                        <PanelHeader
                          title="Data freshness"
                          help="The 48-hour window starts at the source-data time. Active results require an open inpatient encounter without a recorded ICU transfer. Counts use one latest assessment per patient."
                        />
                        <dl className="space-y-3 p-5 text-sm">
                          <div className="flex justify-between gap-3">
                            <dt>Active prediction windows</dt>
                            <dd className="font-semibold">{d.active_assessed}</dd>
                          </div>
                          <div className="flex justify-between gap-3">
                            <dt>Historical results</dt>
                            <dd className="font-semibold">{d.total_patients - d.risk_distribution.unassessed - d.active_assessed}</dd>
                          </div>
                          <div className="flex justify-between gap-3 border-t pt-3 text-xs text-muted">
                            <dt>Latest source data</dt>
                            <dd>{d.latest_assessment_at ? formatTime(d.latest_assessment_at) : "None"}</dd>
                          </div>
                        </dl>
                      </Panel>
                      <Alerts d={d} />
                    </div>
                  </>
                ) : (
                  <>
                    {trend(d)}
                    {distribution(d)}
                  </>
                )}
              </div>
              {clinical && (
                <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2.2fr)_minmax(20rem,1fr)]">
                  <Recent rows={d.recent_assessments} />
                  <Panel>
                    <PanelHeader title="Recent activity" />
                    {d.activity.length ? (
                      <ul className="divide-y">
                        {d.activity.slice(0, 6).map((e, i) => (
                          <li key={i} className="px-5 py-3 text-sm">
                            <Link to={`/patients/${e.patient_id}`} className="font-semibold text-teal-dark hover:underline">
                              {e.patient_name}
                            </Link>
                            <span className="ml-2 text-xs text-muted" title={formatTime(e.at)}>
                              {formatRelative(e.at)}
                            </span>
                            <p className="text-muted">{e.actor ? e.actor + " " + e.text : sentence(e.text)}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="p-5 text-muted">No activity recorded.</p>
                    )}
                  </Panel>
                </div>
              )}
              <Intelligence d={d} />
            </div>
          </>
        )}
      </Async>
    </>
  );
}
