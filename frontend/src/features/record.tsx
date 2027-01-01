import { Building2, ChevronDown, ClipboardList, FileText } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { EmptyState } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useDocuments } from "@/hooks/useData";
import type { PatientDetail } from "@/types/api";
import { cn, formatDate, formatTime, sentence } from "@/utils/format";

function Entries<T extends { id: string }>({ title, items, empty, children }: { title: string; items: T[]; empty: string; children: (item: T) => ReactNode }) {
  return (
    <Panel>
      <PanelHeader title={title} />
      {items.length ? (
        <ul className="divide-y text-sm">
          {items.map((i) => (
            <li key={i.id} className="px-4 py-2.5">
              {children(i)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="p-4 text-sm text-muted">{empty}</p>
      )}
    </Panel>
  );
}
const Sub = ({ children }: { children: ReactNode }) => <span className="block text-xs text-muted">{children}</span>;

export const Diagnoses = ({ p }: { p: PatientDetail }) => (
  <Entries title="Diagnoses" items={p.diagnoses} empty="No diagnoses recorded">
    {(d) => (
      <span className="flex items-start justify-between gap-3">
        <span>
          <span className="font-medium">{d.name}</span>
          <Sub>
            {sentence(d.status)}, recorded {formatDate(d.recorded_on)}
          </Sub>
        </span>
        {d.code && <span className="shrink-0 rounded-sm bg-sunken px-1.5 text-xs text-muted tabular-nums">{d.code}</span>}
      </span>
    )}
  </Entries>
);

export const Medications = ({ items, title = "Medications" }: { items: PatientDetail["medications"]; title?: string }) => (
  <Entries title={title} items={items} empty="None recorded. The list may be incomplete.">
    {(m) => (
      <span className="flex items-start justify-between gap-3">
        <span>
          <span className={cn("font-medium", m.stopped_on && "text-muted")}>{sentence(m.name)}</span>
          <Sub>{[m.dose, m.route, m.frequency].filter(Boolean).join(", ") || "Dose not recorded"}</Sub>
        </span>
        <span className="shrink-0 text-right text-xs text-muted">{m.stopped_on ? `Stopped ${formatDate(m.stopped_on)}` : m.started_on ? `Since ${formatDate(m.started_on)}` : "Start not recorded"}</span>
      </span>
    )}
  </Entries>
);

export const Allergies = ({ p }: { p: PatientDetail }) => (
  <Entries title="Allergies" items={p.allergies} empty="None recorded. Confirm with the patient.">
    {(a) => (
      <>
        <span className="font-medium">{a.substance}</span>
        <Sub>{[a.reaction, a.severity].filter(Boolean).join(", ") || "Reaction not recorded"}</Sub>
      </>
    )}
  </Entries>
);

type Kind = "admission" | "diagnosis" | "document";
interface Event {
  id: string;
  kind: Kind;
  at: string;
  title: string;
  note: string;
  detail?: [string, string][];
}
const kinds: Record<Kind, { label: string; icon: LucideIcon }> = {
  admission: { label: "Admissions", icon: Building2 },
  diagnosis: { label: "Diagnoses", icon: ClipboardList },
  document: { label: "Documents", icon: FileText },
};

/** Admissions, diagnoses and documents in one order. Admissions open to show their details. */
export function Timeline({ p, limit }: { p: PatientDetail; limit?: number }) {
  const documents = useDocuments(p.id);
  const [kind, setKind] = useState<Kind | "all">("all");
  const events = useMemo(() => {
    const out: Event[] = [
      ...p.encounters.map((e): Event => {
        const detail: [string, string][] = [["Admitted", formatTime(e.admitted_at)]];
        if (e.icu_transfer_at) detail.push(["Transferred to ICU", formatTime(e.icu_transfer_at)]);
        detail.push(["Discharged", e.discharged_at ? formatTime(e.discharged_at) : "Still admitted"]);
        if (e.disposition) detail.push(["Outcome", sentence(e.disposition)]);
        return { id: e.id, kind: "admission", at: e.admitted_at, title: e.reason, note: [sentence(e.kind), e.ward, e.icu_transfer_at && "ICU transfer"].filter(Boolean).join(", "), detail };
      }),
      ...p.diagnoses.map((d): Event => ({ id: d.id, kind: "diagnosis", at: d.recorded_on, title: d.name, note: [sentence(d.status), d.code].filter(Boolean).join(", ") })),
      ...(documents.data ?? []).map((d): Event => ({ id: d.id, kind: "document", at: d.document_date ?? d.created_at, title: d.title, note: sentence(d.kind) })),
    ];
    return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [p, documents.data]);
  const shown = (kind === "all" ? events : events.filter((e) => e.kind === kind)).slice(0, limit);
  return (
    <Panel>
      <PanelHeader
        title="Clinical timeline"
        note={limit && events.length > limit ? `Latest ${limit} of ${events.length} events` : "Newest first"}
        action={
          <Segmented<Kind | "all"> label="Events" value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, ...(Object.keys(kinds) as Kind[]).map((k) => ({ value: k, label: kinds[k].label }))]} />
        }
      />
      {shown.length ? (
        <ol className="px-4 py-4 sm:px-5">
          {shown.map((e) => {
            const Icon = kinds[e.kind].icon;
            const head = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{e.title}</span>
                  <Sub>{e.note}</Sub>
                </span>
                <time dateTime={e.at} className="shrink-0 text-xs text-muted">
                  {formatDate(e.at)}
                </time>
              </>
            );
            return (
              <li key={e.id} className="relative pb-4 pl-10 text-sm after:absolute after:top-7 after:bottom-0 after:left-3.5 after:w-px after:bg-line last:pb-0 last:after:hidden">
                <span className={cn("absolute top-0 left-0 flex size-7 items-center justify-center rounded-full border", e.kind === "admission" ? "border-teal-soft bg-teal-wash text-teal-dark" : "bg-surface text-muted")}>
                  <Icon className="size-3.5" aria-hidden />
                </span>
                {e.detail ? (
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-start gap-3 rounded-sm [&::-webkit-details-marker]:hidden">
                      {head}
                      <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
                    </summary>
                    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 rounded-md bg-canvas px-3 py-2">
                      {e.detail.map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-muted">{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ) : (
                  <div className="flex items-start gap-3 pr-7">{head}</div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyState title="Nothing recorded" />
      )}
    </Panel>
  );
}
