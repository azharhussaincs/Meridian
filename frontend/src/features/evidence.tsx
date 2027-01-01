import { ArrowUpRight, BrainCircuit, ClipboardList, FileText, FlaskConical, HeartPulse, type LucideIcon, Pill, Quote, Sparkles } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Link } from "react-router";
import { Notice } from "@/components/ui/feedback";
import type { Evidence, GenerationInfo, Statement } from "@/types/api";
import { cn, formatDate, localTimes } from "@/utils/format";
import { DocumentViewer } from "./documents";

const KINDS: Record<string, { name: string; icon: LucideIcon; tab?: string }> = {
  lab: { name: "Laboratory", icon: FlaskConical, tab: "labs" },
  vital: { name: "Vital signs", icon: HeartPulse, tab: "vitals" },
  medication: { name: "Medications", icon: Pill, tab: "medications" },
  allergy: { name: "Allergies", icon: Pill, tab: "medications" },
  discrepancy: { name: "Record check", icon: ClipboardList, tab: "medications" },
  diagnosis: { name: "Diagnoses", icon: ClipboardList, tab: "history" },
  encounter: { name: "Admissions", icon: ClipboardList, tab: "history" },
  prediction: { name: "Risk model", icon: BrainCircuit },
  document: { name: "Document", icon: FileText },
};
const action = "mt-1 inline-flex items-center gap-1 font-medium text-teal-dark hover:underline";

/** Opens the place in the record that a passage came from. */
function SourceLink({ e, patientId }: { e: Evidence; patientId: string }) {
  const kind = KINDS[e.source_type];
  const to = e.source_type === "prediction" ? `/assessments/${e.source_ids[0]}` : kind?.tab && `/patients/${patientId}?tab=${kind.tab}`;
  if (!to) return null;
  return (
    <Link to={to} className={action}>
      {e.source_type === "prediction" ? "Open assessment" : "Open in record"}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </Link>
  );
}

/** The passages a text relies on, numbered to match its citations. Set apart from anything a model wrote. */
function Sources({ evidence, title, anchor, wide, patientId }: { evidence: Evidence[]; title: string; anchor: string; wide: boolean; patientId?: string }) {
  const [open, setOpen] = useState<Evidence>();
  return (
    <div className="min-w-0">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <Quote className="size-3.5 text-muted" aria-hidden />
        {title}
      </h3>
      <ol className={cn("grid gap-2", wide && "@xl:grid-cols-2")}>
        {evidence.map((e, i) => {
          const Icon = KINDS[e.source_type]?.icon ?? FileText;
          return (
          <li key={e.label} id={`${anchor}-${e.label}`} className="flex scroll-mt-20 gap-3 rounded-r-md border-l-2 border-line-strong/60 bg-canvas py-2 pr-3 pl-3 text-sm transition-colors target:border-teal target:bg-teal-wash">
            <span className="w-4 shrink-0 text-right font-semibold text-teal-dark tabular-nums">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="mb-0.5 flex items-center gap-1 text-xs text-muted">
                <Icon className="size-3.5" aria-hidden />
                {KINDS[e.source_type]?.name ?? "Record"}
              </p>
              <p className="font-medium">
                {e.title}
                {e.document_id && e.recorded_at && <span className="font-normal text-muted">, {formatDate(e.recorded_at)}</span>}
              </p>
              <p className="mt-0.5 break-words text-muted">{e.document_id ? e.excerpt : localTimes(e.excerpt)}</p>
              {e.document_id ? (
                <button type="button" onClick={() => setOpen(e)} className={action}>
                  <FileText className="size-3.5" aria-hidden />
                  Open in document
                </button>
              ) : (
                patientId && <SourceLink e={e} patientId={patientId} />
              )}
            </div>
          </li>
          );
        })}
      </ol>
      <DocumentViewer
        id={open?.document_id ?? undefined}
        focus={open && open.start_char !== null && open.end_char !== null ? { start: open.start_char, end: open.end_char } : undefined}
        onClose={() => setOpen(undefined)}
      />
    </div>
  );
}

interface CitedProps {
  stacked?: boolean;
  groups: { title?: string; items: Statement[] }[];
  evidence: Evidence[];
  sourcesTitle?: string;
  /** Says who wrote the statements. Shown above them. */
  author?: GenerationInfo;
  /** Lets each source link back to its place in this patient's record. */
  patientId?: string;
  children?: ReactNode;
}
/** Statements beside the source passages their citations point to. */
export function CitedText({ stacked, groups, evidence, sourcesTitle = "Retrieved evidence", author, patientId, children }: CitedProps) {
  const anchor = useId();
  const number = new Map(evidence.map((e, i) => [e.label, i + 1]));
  const shown = groups.filter((g) => g.items.length);
  const written = author?.mode === "generative";
  const text = shown.length > 0 || !!children;
  return (
    <div className="@container">
      <div className={cn("grid items-start gap-x-8 gap-y-5", !stacked && text && evidence.length > 0 && "@2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]")}>
        {text && (
          <div className="min-w-0 space-y-4">
            {author && shown.length > 0 && (
              <p className={cn("inline-flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-xs font-semibold", written ? "bg-teal-wash text-teal-dark" : "bg-sunken text-muted")}>
                {written ? <Sparkles className="size-3.5" aria-hidden /> : <Quote className="size-3.5" aria-hidden />}
                {written ? "AI interpretation" : author.provider==="rules" ? "Record check · deterministic" : "Excerpts from the record"}
              </p>
            )}
            {shown.map((g, i) => (
              <div key={g.title ?? i}>
                {g.title && <h3 className="mb-1.5 text-sm font-semibold">{g.title}</h3>}
                <ul className="space-y-2">
                  {g.items.map((s) => (
                    <li key={s.text} className="max-w-[70ch] text-base leading-relaxed">
                      {written ? s.text : localTimes(s.text)}{" "}
                      {s.evidence_ids.map((label) =>
                        number.has(label) ? (
                          <a
                            key={label}
                            href={`#${anchor}-${label}`}
                            aria-label={`Source ${number.get(label)}`}
                            className="mx-0.5 inline-flex min-w-5 justify-center rounded-sm border border-teal-soft px-1 text-xs font-semibold text-teal-dark transition-colors hover:border-teal hover:bg-teal-wash"
                          >
                            {number.get(label)}
                          </a>
                        ) : null,
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {children}
          </div>
        )}
        {evidence.length > 0 && <Sources evidence={evidence} title={sourcesTitle} anchor={anchor} wide={!text || !!stacked} patientId={patientId} />}
      </div>
    </div>
  );
}

export function GenerationNote({ info }: { info: GenerationInfo }) {
  const source = info.mode === "generative" ? `Written by ${info.model} (${info.provider}) from the sources listed.` : "Taken directly from the record. No language model wrote this.";
  return (
    <div className="space-y-2 border-t pt-3 text-xs text-muted">
      {info.notice && <Notice>{info.notice}</Notice>}
      <p>
        {source} {info.withheld_statements > 0 && `${info.withheld_statements} unsupported ${info.withheld_statements === 1 ? "statement was" : "statements were"} removed. `}Check it against the record before relying on it.
      </p>
    </div>
  );
}

export function PlainList({ title, items }: { title?: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      {title && <h3 className="mb-1.5 text-sm font-semibold">{title}</h3>}
      <ul className="space-y-1 text-sm">
        {items.map((t) => (
          <li key={t} className="relative pl-3.5 before:absolute before:top-[0.55em] before:left-0 before:size-1 before:rounded-full before:bg-line-strong">
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}
