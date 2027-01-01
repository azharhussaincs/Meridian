import { predictionWindow } from "@/utils/window";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Activity, BookOpenText, FileSearch, FlaskConical, HeartPulse, LoaderCircle, SendHorizontal, Sparkles, UsersRound } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Avatar } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState, LoadingRows, Notice } from "@/components/ui/feedback";
import { Field, Textarea } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { Generation, Retrieval } from "@/features/Generation";
import { percent } from "@/utils/format";
import { PageHeader } from "@/components/ui/page";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { CitedText, GenerationNote, PlainList } from "@/features/evidence";
import { PatientPicker } from "@/features/PatientPicker";
import { AllergyNote, CurrentRisk } from "@/features/PatientSummary";
import { useAuth } from "@/hooks/useAuth";
import { useAssessments, useAiStatus, useAskHistory, usePatient } from "@/hooks/useData";
import { api } from "@/services/api";
import type { AiStatus, AnswerOutput, LlmResult, PatientDetail, Reading } from "@/types/api";
import { cn, formatDate, formatTime, reading, sentence } from "@/utils/format";
import { latestByCode, rangeFlag } from "@/utils/readings";

type Answer = LlmResult<AnswerOutput>;
const pending = (a: Answer) => a.status === "queued" || a.status === "running";

const SUGGESTIONS = [
  "Summarise the patient's clinical history",
  "Identify important abnormal laboratory results",
  "What evidence supports the current risk assessment?",
  "Identify changes in the patient's condition",
  "What important clinical information is missing?",
  "Explain the patient's predicted risk",
];

export function AnswerCard({ answer, patientId, retry }: { answer: Answer; patientId?: string; retry?: () => void }) {
  const { user } = useAuth();
  const out = answer.output;
  const sourceId = out?.supporting_evidence.find(e=>e.source_type==="prediction")?.source_ids[0];
  const stored = useAssessments(sourceId && !answer.config?.prediction ? patientId : undefined);
  const prediction = answer.config?.prediction ?? stored.data?.find(a=>a.id===sourceId);
  if (!out) return null;
  return (
    <article className="border-b last:border-b-0">
      <div className="flex items-start gap-3 bg-canvas px-4 py-3 sm:px-5">
        {user && <Avatar name={user.full_name} tone="dark" />}
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{out.question}</h2>
          <p className="text-xs text-muted">{formatTime(answer.created_at)}</p>
        </div>
      </div>
      <div className="space-y-4 p-4 sm:p-5" aria-live="polite">
        {answer.status === "failed" && (
          <Notice tone="warning">{answer.error ?? "A written answer could not be prepared."} The record excerpts are still shown.</Notice>
        )}
        {!out.established && <Notice tone="warning">The available records do not establish an answer to this question.</Notice>}
        {pending(answer) && <Generation item={answer} />}
        {prediction && (
          <Link className="block rounded-md border p-3 text-sm font-medium text-teal-dark hover:underline" to={`/assessments/${prediction.id}`}>
            Saved prediction · {percent(prediction.probability)} · {sentence(prediction.category)} ·{" "}
            {predictionWindow(prediction.index_time)} → View factors
          </Link>
        )}
        <CitedText
          stacked
          author={out.generation}
          patientId={patientId}
          groups={[{ items: out.statements }]}
          evidence={out.supporting_evidence}
          sourcesTitle={out.established ? "Retrieved evidence" : "Closest records checked"}
        >
          <PlainList title={out.established ? "Not found in the sources searched" : "What the check found"} items={out.missing_information} />
        </CitedText>
        {!pending(answer) && <GenerationNote info={out.generation} />}
        {retry && !pending(answer) && (answer.status === "failed" || out.generation.mode === "extractive") && (
          <Button size="sm" variant="secondary" onClick={retry}>
            Retry question
          </Button>
        )}
      </div>
    </article>
  );
}

const engine = (s: AiStatus) => (s.generative ? `${s.external ? "External" : "Local"} provider · ${s.model}` : "Generation unavailable · record excerpts only");

function Composer({
  patient,
  busy,
  error,
  onAsk,
  suggest,
  initial,
  save,
}: {
  save: (value: string) => void;
  patient: PatientDetail;
  initial: string;
  busy: boolean;
  error?: string;
  suggest: boolean;
  onAsk: (question: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(initial);
  const [open, setOpen] = useState(suggest);
  const submit = async () => {
    if (busy) return;
    const asked = text;
    // Cleared at once, so a question typed while this one is answered is kept. Put back if asking fails.
    setText("");
    save("");
    if (!(await onAsk(asked)))
      setText((now) => {
        save(now || asked);
        return now || asked;
      });
  };
  return (
    <div className="border-t bg-surface max-lg:sticky max-lg:bottom-0">
      {open && (
        <div
          className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto px-4 pt-3 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[scrollbar-width:none]"
          role="group"
          aria-label="Suggested questions"
        >
          {SUGGESTIONS.map((q) => (
            <Button
              key={q}
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void onAsk(q)}
              className="h-auto min-h-control-sm shrink py-1.5 text-left font-medium whitespace-normal max-sm:w-60 max-sm:shrink-0"
            >
              {q}
            </Button>
          ))}
        </div>
      )}
      <form
        method="post"
        noValidate
        className="p-3 sm:px-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={`Question about ${patient.full_name}`} required error={error}>
          {(p) => (
            <Textarea
              maxLength={500}
              rows={1}
              className="field-sizing-content max-h-40 min-h-12 w-full resize-none bg-canvas py-3"
              placeholder="For example: when did the creatinine start to rise?"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                save(e.target.value);
              }}
              onKeyDown={(e: KeyboardEvent) => {
                // Enter also confirms a word in many input methods, so that press must not send the question.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
              {...p}
            />
          )}
        </Field>
        <div className="mt-2 flex items-center justify-between gap-3">
          <Button variant="ghost" size="sm" className="-ml-2" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide suggestions" : "Suggested questions"}
          </Button>
          <span className="flex items-center gap-3">
            <span className="text-xs text-muted max-sm:hidden xl:max-2xl:hidden">Enter to ask, Shift and Enter for a new line</span>
            <Button type="submit" loading={busy}>
              {!busy && <SendHorizontal aria-hidden />}
              Ask
            </Button>
          </span>
        </div>
      </form>
    </div>
  );
}

function Conversation({ patient, initial, save }: { patient: PatientDetail; initial: string; save: (value: string) => void }) {
  const client = useQueryClient();
  const history = useAskHistory(patient.id);
  const status = useAiStatus();
  const [error, setError] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLDivElement>(null);
  const ask = useMutation({
    mutationFn: (question: string) => api.post<Answer>("/ai/ask", { patient_id: patient.id, question }, AbortSignal.timeout(90000)),
    onSuccess: (a) => client.setQueryData<Answer[]>(["ask-history", patient.id], (old = []) => [...old.filter((x) => x.id !== a.id), a]),
    onError: (e) => setError(e.message),
  });
  const count = history.data?.length ?? 0;
  const latestId = history.data?.at(-1)?.id;
  const asked = ask.isSuccess || ask.isPending;
  // Shows the start of the newest answer. The panel scrolls by itself on wide screens, the page does on narrow ones.
  useEffect(() => {
    const [panel, item] = [box.current, last.current];
    if (!panel || !item) return;
    if (panel.scrollHeight > panel.clientHeight + 1) panel.scrollTop = ask.isPending ? panel.scrollHeight : item.offsetTop;
    else if (asked) item.scrollIntoView({ block: "start" });
  }, [latestId, ask.isPending, asked]);
  const submit = async (question: string) => {
    if (question.trim().length < 3) {
      setError("Enter a question");
      return false;
    }
    setError(undefined);
    return ask.mutateAsync(question.trim()).then(
      () => true,
      () => false,
    );
  };
  return (
    <Panel className="flex min-w-0 flex-col max-lg:h-[max(34rem,calc(100dvh-var(--spacing-topbar)-13rem))] lg:h-full">
      <PanelHeader
        title={patient.full_name}
        note={`${patient.mrn} · ${sentence(patient.admission_status)} · ${patient.encounters[0]?.ward ?? "No ward recorded"}`}
        action={
          <span className="text-xs text-muted">{status.data ? engine(status.data) : status.isError ? "Provider status unavailable" : "Checking provider"}</span>
        }
      />
      <div ref={box} className="relative min-h-0 flex-1 overflow-y-auto">
        <Async query={history}>
          {(rows) =>
            rows.length || ask.isPending ? (
              <>
                {rows.map((a, i) => (
                  <div key={a.id} ref={i === rows.length - 1 ? last : undefined} className="animate-fade scroll-mt-16">
                    <AnswerCard answer={a} patientId={patient.id} retry={!ask.isPending && a.output ? () => void submit(a.output!.question) : undefined} />
                  </div>
                ))}
                {ask.isPending && (
                  <p role="status" className="flex items-center gap-2 border-t p-5 text-sm text-muted">
                    <LoaderCircle className="size-4 animate-spin text-teal" aria-hidden />
                    <Retrieval />
                  </p>
                )}
              </>
            ) : (
              <EmptyState icon={FileSearch} title={`Ask about ${patient.full_name}'s record`} className="py-14">
                {initial
                  ? "Check the draft question below, then select Ask."
                  : "Choose a suggested question or write your own. Check each answer against the linked sources."}
              </EmptyState>
            )
          }
        </Async>
      </div>
      {!history.isPending && (
        <Composer patient={patient} busy={ask.isPending} error={error} onAsk={submit} save={save} initial={initial} suggest={!count && !initial} />
      )}
    </Panel>
  );
}

const Block = ({ title, to, children }: { title: string; to: string; children: ReactNode }) => (
  <section className="border-t p-4">
    <h3 className="mb-2 flex items-baseline justify-between gap-2 text-sm font-semibold">
      {title}
      <Link to={to} className="text-xs font-medium text-teal-dark hover:underline" aria-label={`Open ${title.toLowerCase()} in the record`}>
        Open
      </Link>
    </h3>
    {children}
  </section>
);

function Values({ rows, limit }: { rows: Reading[]; limit: number }) {
  if (!rows.length) return <p className="text-sm text-muted">None recorded</p>;
  // Out-of-range values first. The sort is stable, so the usual order is kept within each part.
  const shown = [...rows].sort((a, b) => Number(!!rangeFlag(b)) - Number(!!rangeFlag(a))).slice(0, limit);
  return (
    <dl className="space-y-1 text-sm">
      {shown.map((r) => {
        const flag = rangeFlag(r);
        return (
          <div key={r.code} className="flex justify-between gap-3">
            <dt className="text-muted">{r.label}</dt>
            <dd className={cn("text-right tabular-nums", flag && "font-semibold text-high-ink")}>
              {reading(r.value, r.unit)} {flag && <span className="text-xs font-normal">{flag}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** The current picture beside the conversation, so an answer can be judged against it. */
function Context({ p }: { p: PatientDetail }) {
  const tab = (t: string) => `/patients/${p.id}?tab=${t}`;
  const evidence = useAskHistory(p.id,false).data?.at(-1)?.output?.supporting_evidence;
  const active = p.diagnoses.filter((d) => d.status !== "resolved");
  return (
    <Panel className="lg:h-full lg:overflow-y-auto">
      <div className="space-y-3 p-4">
        <div>
          <h2 className="font-semibold">Patient context</h2>
          <p className="text-sm text-muted">
            {p.age} years, {p.sex}, {p.primary_diagnosis ?? "no primary diagnosis"}
          </p>
        </div>
        <CurrentRisk id={p.id} />
        <AllergyNote p={p} />
      </div>
      {!!evidence?.length && (
        <details className="border-t p-4">
          <summary className="cursor-pointer text-sm font-semibold text-teal-dark">Latest answer sources ({evidence.length})</summary>
          <div className="mt-4"><CitedText evidence={evidence} patientId={p.id} groups={[]} sourcesTitle="Retrieved entries" /></div>
        </details>
      )}
      <Block title="Recent laboratory results" to={tab("labs")}>
        <Values rows={latestByCode(p.labs)} limit={6} />
      </Block>
      <Block title="Vital signs" to={tab("vitals")}>
        <Values rows={latestByCode(p.vitals)} limit={7} />
      </Block>
      <Block title="Active diagnoses" to={tab("history")}>
        {active.length ? (
          <ul className="space-y-1 text-sm">
            {active.map((d) => (
              <li key={d.id} className="flex justify-between gap-3">
                {d.name}
                <span className="text-xs text-muted">{d.code}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">None recorded</p>
        )}
      </Block>
      <Block title="Relevant history" to={tab("history")}>
        {p.encounters.length ? (
          <ul className="space-y-2 text-sm">
            {p.encounters.slice(0, 3).map((e) => (
              <li key={e.id}>
                {e.reason || sentence(e.kind)}
                <span className="block text-xs text-muted">{[e.ward, formatDate(e.admitted_at)].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No admissions recorded</p>
        )}
      </Block>
    </Panel>
  );
}

const STARTERS = [BookOpenText, FlaskConical, HeartPulse, Activity];

/** A starter becomes an editable draft only after the user chooses a patient. */
function Starters({ draft, onDraft }: { draft: string; onDraft: (question: string) => void }) {
  return (
    <Panel className="flex flex-col items-center justify-center overflow-y-auto px-5 py-8 text-center sm:px-8">
      <div className="mx-auto my-auto w-full max-w-2xl">
        <span className="mx-auto mb-6 flex size-15 items-center justify-center rounded-[1.25rem] bg-teal text-white shadow-sm ring-8 ring-teal-wash">
          <Sparkles className="size-7" aria-hidden />
        </span>
        <h2 className="text-2xl font-semibold tracking-tighter">Ask about a patient</h2>
        <p role="status" className="mx-auto mt-2 max-w-[48ch] text-sm leading-relaxed text-muted">
          {draft
            ? "Select a patient to edit your question before sending it."
            : "Select a patient to start, or choose a question first. Copilot searches only the selected record."}
        </p>
        <div className="mt-8 grid gap-3 text-left sm:grid-cols-2">
          {STARTERS.map((Icon, i) => {
            const question = SUGGESTIONS[i]!;
            return (
              <button
                key={question}
                type="button"
                aria-pressed={draft === question}
                onClick={() => onDraft(draft === question ? "" : question)}
                className="flex items-start gap-3 rounded-lg border bg-surface p-4 text-left text-sm font-medium transition-colors hover:border-teal/50 hover:bg-canvas aria-pressed:border-teal aria-pressed:bg-teal-wash"
              >
                <Icon className="mt-px size-5 shrink-0 text-teal" aria-hidden />
                {question}
              </button>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

export default function Copilot() {
  const [params, setParams] = useSearchParams();
  const id = params.get("patient") ?? undefined;
  const patient = usePatient(id);
  const [draft, setDraft] = useState("");
  const workspace = useRef<HTMLDivElement>(null);
  const selectDraft = (text: string) => {
    setDraft(text);
    if (text && window.matchMedia("(width < 64rem)").matches) {
      workspace.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    }
  };
  const drafts = useRef(new Map<string, string>());
  const [drawer, setDrawer] = useState(false);
  const [switching, setSwitching] = useState(false);
  const pick = (p: string) => {
    if (draft) drafts.current.set(p, draft);
    setSwitching(false);
    setDraft("");
    setParams({ patient: p });
    if (window.matchMedia("(width < 64rem)").matches) window.scrollTo(0, 0);
  };
  return (
    <>
      <PageHeader
        title="Clinical AI Copilot"
        note="Verify AI interpretations against the linked entries in the patient’s record."
        actions={
          id && (
            <>
              <Button variant="secondary" onClick={() => setSwitching(true)}>
                <UsersRound aria-hidden />
                Change patient
              </Button>
              <Button variant="secondary" className="lg:hidden" onClick={() => setDrawer(true)}>
                <FileSearch aria-hidden />
                Evidence
              </Button>
            </>
          )
        }
      />
      <Dialog title="Change patient" open={switching} onOpenChange={setSwitching}>
        <PatientPicker onPick={pick} picked={id} className="h-[70dvh]" />
      </Dialog>
      <div
        ref={workspace}
        className={cn(
          "grid gap-5 lg:h-[calc(100dvh-var(--spacing-topbar)-9rem)] lg:min-h-[36rem] lg:grid-rows-[minmax(0,1fr)]",
          id ? "lg:grid-cols-[minmax(0,1fr)_minmax(20rem,30%)]" : "lg:grid-cols-[minmax(20rem,36%)_minmax(0,1fr)]",
        )}
      >
        {!id && <PatientPicker onPick={pick} className="max-lg:h-[48dvh] max-lg:min-h-[22rem]" />}
        {id ? (
          <Async
            query={patient}
            skeleton={
              <Panel>
                <LoadingRows />
              </Panel>
            }
          >
            {(p) => (
              <>
                <Conversation key={p.id} patient={p} initial={drafts.current.get(p.id) ?? ""} save={(value) => drafts.current.set(p.id, value)} />
                <div className="min-h-0 max-lg:hidden">
                  <Context key={p.id} p={p} />
                </div>
                <Dialog title={`Evidence · ${p.full_name}`} size="drawer" open={drawer} onOpenChange={setDrawer}>
                  <Context p={p} />
                </Dialog>
              </>
            )}
          </Async>
        ) : (
          <Starters draft={draft} onDraft={selectDraft} />
        )}
      </div>
    </>
  );
}
