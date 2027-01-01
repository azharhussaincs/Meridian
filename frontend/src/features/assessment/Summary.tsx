import { useMutation } from "@tanstack/react-query";
import { FileText, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, Notice, Skeleton } from "@/components/ui/feedback";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { Generation } from "@/features/Generation";
import { CitedText, GenerationNote, PlainList } from "@/features/evidence";
import { useAuth } from "@/hooks/useAuth";
import { showError, useLlmResult } from "@/hooks/useData";
import { api } from "@/services/api";
import type { Assessment, LlmResult, SummaryOutput } from "@/types/api";

/** Says that writing is in progress and holds the space the text will take. */
export function Writing({ children }: { children: string }) {
  return (
    <div>
      <p className="flex items-start gap-2 text-sm text-muted">
        <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-teal" aria-hidden />
        {children}
      </p>
      <div className="mt-3 max-w-[70ch] space-y-2">
        <Skeleton className="h-3" />
        <Skeleton className="h-3 w-11/12" />
        <Skeleton className="h-3 w-3/5" />
      </div>
    </div>
  );
}

export function Summary({ assessment }: { assessment: Assessment }) {
  const { can } = useAuth();
  const [started, setStarted] = useState<LlmResult<SummaryOutput> | null>(assessment.summary);
  const { data: result } = useLlmResult(started);
  const generate = useMutation({
    mutationFn: () => api.post<LlmResult<SummaryOutput>>("/ai/summarize", { patient_id: assessment.patient_id, assessment_id: assessment.id }),
    onSuccess: setStarted,
    onError: showError,
  });
  const busy = result?.status === "queued" || result?.status === "running";
  const out = result?.status === "ready" ? result.output : null;
  return (
    <Panel>
      <PanelHeader
        title="AI clinical summary"
        note="Generated text that explains the record. It cannot change the estimate."
        action={
          can("ai:use") && (
            <Button size="sm" variant="secondary" loading={generate.isPending || busy} onClick={() => generate.mutate()}>
              {busy ? "Writing" : result?.status === "failed" ? "Retry summary" : out ? "Write again" : "Write summary"}
            </Button>
          )
        }
      />
      <div className="space-y-4 p-4" aria-live="polite">
        {busy && can("ai:use") && <Generation item={result} />}
        {result?.status === "failed" && <Notice tone="warning">{result.error ?? "The summary could not be written."}</Notice>}
        {out && (
          <>
            <CitedText
              author={out.generation}
              patientId={assessment.patient_id}
              groups={[
                { title: "Overview", items: out.overview },
                { title: "Findings associated with risk", items: out.identified_risk_factors },
              ]}
              evidence={out.supporting_evidence}
            >
              <PlainList title="Uncertainty" items={out.uncertainty_notes} />
              <PlainList title="Missing information" items={out.missing_information} />
            </CitedText>
            <GenerationNote info={out.generation} />
          </>
        )}
        {!result && (
          <EmptyState icon={FileText} title="No summary yet" className="py-6">
            A summary describes the record behind this estimate, with a source for every statement.
          </EmptyState>
        )}
      </div>
    </Panel>
  );
}
