import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Download, FileText, LoaderCircle, Sparkles, Upload, X } from "lucide-react";
import { type DragEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Async, EmptyState, Notice } from "@/components/ui/feedback";
import { Field, FormActions, Input, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { useAuth } from "@/hooks/useAuth";
import { showError, useDocument, useDocuments } from "@/hooks/useData";
import { api } from "@/services/api";
import type { ClinicalDocument, DocumentDetail, Entity } from "@/types/api";
import { cn, formatDate, sentence } from "@/utils/format";

const TYPES = [".pdf", ".txt", ".csv", ".json"];
const MAX_MB = 10;

export function validateFile(file: File | undefined): string | undefined {
  if (!file) return "Choose a file";
  if (!TYPES.some((t) => file.name.toLowerCase().endsWith(t))) return "Choose a PDF, TXT, CSV or JSON file";
  if (file.size > MAX_MB * 1024 * 1024) return `The file must be ${MAX_MB} MB or smaller`;
  if (!file.size) return "This file is empty";
}

function UploadForm({ patientId, close }: { patientId: string; close: () => void }) {
  const client = useQueryClient();
  const [file, setFile] = useState<File>();
  const [error, setError] = useState<string>();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (form: FormData) => api.upload<ClinicalDocument>("/records/upload", form),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["documents", patientId] });
      toast.success("Document uploaded. Text extraction has started.");
      close();
    },
    onError: (e) => setError(e.message),
  });
  const choose = (f: File | undefined) => {
    setFile(f);
    setError(f && validateFile(f));
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const problem = validateFile(file);
    if (problem || !file) return setError(problem);
    const form = new FormData(e.currentTarget);
    form.set("file", file);
    form.set("patient_id", patientId);
    if (!form.get("document_date")) form.delete("document_date");
    upload.mutate(form);
  };
  return (
    <form method="post" onSubmit={submit} noValidate className="space-y-4 p-5">
      <Notice>Upload synthetic documents only. Never upload records of a real person.</Notice>
      <Field label="File" required error={error} hint={`PDF, TXT, CSV or JSON, up to ${MAX_MB} MB`}>
        {(p) => (
          <div
            onDragOver={(e: DragEvent) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              setOver(false);
              choose(e.dataTransfer.files[0]);
            }}
            className={cn("rounded-md border border-dashed border-line-strong p-5 text-center text-base", over && "bg-teal-wash")}
          >
            <Upload className="mx-auto size-5 text-muted" aria-hidden />
            <p className="mt-2 break-all">{file ? file.name : "Drop a file here"}</p>
            <input ref={input} type="file" accept={TYPES.join(",")} className="sr-only" onChange={(e) => choose(e.target.files?.[0])} {...p} />
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => input.current?.click()}>
              {file ? "Choose another file" : "Choose file"}
            </Button>
          </div>
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Document type" required>
          {(p) => (
            <Select name="kind" {...p}>
              <option value="clinical_note">Clinical note</option>
              <option value="lab_report">Laboratory report</option>
              <option value="discharge_summary">Discharge summary</option>
              <option value="referral">Referral</option>
              <option value="other">Other</option>
            </Select>
          )}
        </Field>
        <Field label="Document date" hint="Needed before results can be added to the record">
          {(p) => <Input type="date" name="document_date" max={new Date().toLocaleDateString("en-CA")} {...p} />}
        </Field>
      </div>
      <FormActions>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" loading={upload.isPending}>
          Upload document
        </Button>
      </FormActions>
    </form>
  );
}

export function UploadDialog({ patientId, open, onOpenChange }: { patientId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Upload clinical document">
      <UploadForm patientId={patientId} close={() => onOpenChange(false)} />
    </Dialog>
  );
}

const NOTES = ["clinical_note", "discharge_summary"];
interface DocumentListProps {
  patientId: string;
  /** Written by the clinical team, or received from elsewhere. Leave out for both. */
  only?: "notes" | "other";
  limit?: number;
  compact?: boolean;
}
export function DocumentList({ patientId, only, limit, compact }: DocumentListProps) {
  const { can } = useAuth();
  const query = useDocuments(patientId);
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState<string>();
  return (
    <Panel>
      <PanelHeader
        title={only === "notes" ? "Clinical notes" : only === "other" ? "Medical documents" : "Clinical documents"}
        note={compact ? undefined : only === "other" ? "Referrals and uploaded files. Open one to review what was extracted." : "Open one to read it and review what was extracted"}
        action={
          can("records:upload") &&
          only !== "notes" && (
            <Button size="sm" variant="secondary" onClick={() => setUploading(true)}>
              <Upload aria-hidden />
              Upload
            </Button>
          )
        }
      />
      <Async query={query} rows={4}>
        {(all) => {
          const docs = all.filter((d) => !only || NOTES.includes(d.kind) === (only === "notes")).slice(0, limit);
          return docs.length ? (
            <ul className={cn("divide-y", compact && "max-h-80 overflow-y-auto")}>
              {docs.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => setViewing(d.id)}
                    disabled={d.status === "processing"}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-base outline-offset-[-2px] hover:bg-sunken/60 disabled:hover:bg-transparent"
                  >
                    {d.status === "processing" ? <LoaderCircle className="size-4 shrink-0 animate-spin text-teal" aria-hidden /> : <FileText className="size-4 shrink-0 text-muted" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{d.title}</span>
                      <span className={cn("block text-sm", d.status === "failed" ? "text-high-ink" : "text-muted")}>
                        {d.status === "processing" ? "Extracting text" : d.status === "failed" ? (d.error ?? "Could not be processed") : `${sentence(d.kind)}, ${d.document_date ? formatDate(d.document_date) : "no date"}`}
                      </span>
                    </span>
                    {d.injection_flags > 0 && <span className="rounded-sm bg-moderate-wash px-1.5 py-0.5 text-xs text-moderate-ink">Suspicious text</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={FileText} title={only === "notes" ? "No clinical notes" : "No documents yet"} className="py-7" />
          );
        }}
      </Async>
      <UploadDialog patientId={patientId} open={uploading} onOpenChange={setUploading} />
      <DocumentViewer id={viewing} onClose={() => setViewing(undefined)} />
    </Panel>
  );
}

export interface Span {
  start: number;
  end: number;
}
export function DocumentViewer({ id, focus, onClose }: { id?: string; focus?: Span; onClose: () => void }) {
  const query = useDocument(id);
  return (
    <Dialog
      open={!!id}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={query.data?.title ?? "Document"}
      description={query.data ? `${sentence(query.data.kind)}, ${query.data.document_date ? formatDate(query.data.document_date) : "no date"}` : undefined}
    >
      <Async query={query}>{(doc) => <ViewerBody key={doc.id} doc={doc} focus={focus} />}</Async>
    </Dialog>
  );
}

const KINDS: Record<Entity["kind"], string> = {
  diagnosis: "Diagnoses",
  allergy: "Allergies",
  medication: "Medications",
  symptom: "Symptoms",
  procedure: "Procedures",
  lab: "Laboratory results",
  vital: "Vital signs",
  date: "Dates",
};

/** Splits text into plain and highlighted pieces. Spans are sorted and must not overlap. */
export function segments(text: string, entities: Pick<Entity, "id" | "start_char" | "end_char">[]) {
  const out: { text: string; id?: string }[] = [];
  let at = 0;
  for (const e of [...entities].sort((a, b) => a.start_char - b.start_char)) {
    if (e.start_char < at) continue;
    if (e.start_char > at) out.push({ text: text.slice(at, e.start_char) });
    out.push({ text: text.slice(e.start_char, e.end_char), id: e.id });
    at = e.end_char;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

function ViewerBody({ doc, focus }: { doc: DocumentDetail; focus?: Span }) {
  const { can } = useAuth();
  const client = useQueryClient();
  const [active, setActive] = useState<string>();
  const marked = useRef<HTMLElement>(null);
  useEffect(() => marked.current?.scrollIntoView({ block: "center" }), []);

  const refresh = () => {
    client.invalidateQueries({ queryKey: ["document", doc.id] });
    client.invalidateQueries({ queryKey: ["patient", doc.patient_id] });
  };
  const review = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => api.post<{ message: string }>(`/records/${doc.id}/entities/${id}/review`, { accept }),
    onSuccess: (r) => {
      toast.success(r.message);
      refresh();
    },
    onError: showError,
  });
  const extract = useMutation({
    mutationFn: () => api.post<{ message: string }>("/ai/extract", { document_id: doc.id, use_llm: true }),
    onSuccess: (r) => {
      toast.info(r.message);
      refresh();
    },
    onError: showError,
  });

  if (doc.status !== "ready" || !doc.text) return <EmptyState icon={FileText} title={doc.error ?? "This document has no text"} />;
  const text = doc.text;
  const groups = Object.entries(KINDS)
    .map(([kind, label]) => ({ label, items: doc.entities.filter((e) => e.kind === kind) }))
    .filter((g) => g.items.length);
  return (
    <div className="grid lg:h-[68dvh] lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="overflow-y-auto p-5 lg:border-r">
        {doc.injection_flags > 0 && (
          <div className="mb-4">
            <Notice tone="warning">This document contains text that looks like instructions to an AI system. That text is removed before any language model sees it.</Notice>
          </div>
        )}
        <p className="max-w-[68ch] text-base leading-7 whitespace-pre-wrap">
          {focus ? (
            <>
              {text.slice(0, focus.start)}
              <mark ref={marked} className="bg-teal-wash text-ink ring-1 ring-teal/50">
                {text.slice(focus.start, focus.end)}
              </mark>
              {text.slice(focus.end)}
            </>
          ) : (
            segments(text, doc.entities).map((s, i) =>
              s.id ? (
                <mark
                  key={s.id}
                  onMouseEnter={() => setActive(s.id)}
                  onMouseLeave={() => setActive(undefined)}
                  className={cn("border-b-2 border-cyan bg-transparent text-ink", active === s.id && "bg-teal-wash")}
                >
                  {s.text}
                </mark>
              ) : (
                <span key={i}>{s.text}</span>
              ),
            )
          )}
        </p>
      </div>
      <div className="overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
          <h3 className="text-base font-semibold">Extracted information</h3>
          <div className="flex gap-1">
            {can("ai:use") && can("records:upload") && (
              <Button variant="ghost" size="sm" loading={extract.isPending} onClick={() => extract.mutate()}>
                {!extract.isPending && <Sparkles aria-hidden />}
                {extract.isPending ? "Searching, may take minutes" : "Find more with AI"}
              </Button>
            )}
            {doc.filename && (
              <Button variant="ghost" size="icon" aria-label="Download original file" onClick={() => api.download(`/records/${doc.id}/file`, doc.filename!).catch(showError)}>
                <Download />
              </Button>
            )}
          </div>
        </div>
        {!groups.length && <EmptyState title="No clinical terms were recognised" />}
        {groups.map((g) => (
          <section key={g.label} className="border-b px-4 py-3 last:border-0">
            <h4 className="mb-1.5 text-sm font-medium text-muted">{g.label}</h4>
            <ul className="space-y-1">
              {g.items.map((e) => (
                <li key={e.id} onMouseEnter={() => setActive(e.id)} onMouseLeave={() => setActive(undefined)} className={cn("flex items-start justify-between gap-2 rounded-md px-2 py-1 text-base", active === e.id && "bg-teal-wash")}>
                  <span className="min-w-0">
                    <span className={cn(e.review_status === "rejected" && "text-muted line-through")}>{e.text}</span>
                    <span className="block text-xs text-muted">
                      {[
                        e.negated && (e.kind === "medication" ? "stopped or withheld" : "recorded as absent"),
                        e.normalized && e.normalized.toLowerCase() !== e.text.toLowerCase() && !["lab", "vital", "date"].includes(e.kind) && e.normalized,
                        e.code && `${e.code_system} ${e.code}`,
                        e.qualifier?.replaceAll(" | ", ", "),
                        e.method === "llm" && "suggested by AI",
                        e.promoted && "added to record",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </span>
                  {e.review_status === "pending" && e.kind !== "date" && can("patients:write") ? (
                    <span className="flex shrink-0">
                      <Button variant="ghost" size="icon" className="size-7" aria-label={`Confirm ${e.text}`} disabled={review.isPending} onClick={() => review.mutate({ id: e.id, accept: true })}>
                        <Check className="text-low-ink" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-7" aria-label={`Mark ${e.text} as incorrect`} disabled={review.isPending} onClick={() => review.mutate({ id: e.id, accept: false })}>
                        <X className="text-high-ink" />
                      </Button>
                    </span>
                  ) : (
                    e.review_status !== "pending" && <span className="shrink-0 pt-0.5 text-xs text-muted">{e.review_status === "accepted" ? "Confirmed" : "Incorrect"}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
