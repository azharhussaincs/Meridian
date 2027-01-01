import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { ReviewLabel, reviewText } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/form";
import { useAuth } from "@/hooks/useAuth";
import { showError, useAssessmentEvents } from "@/hooks/useData";
import { api } from "@/services/api";
import type { Assessment } from "@/types/api";
import { actionName } from "@/utils/audit";
import { formatTime } from "@/utils/format";

const reviewSchema = z
  .object({ decision: z.enum(["agreed", "disagreed", "needs_information"], "Choose a decision"), note: z.string().trim().max(2000, "Use at most 2000 characters") })
  .refine((v) => v.decision === "agreed" || v.note.length > 0, { path: ["note"], message: "Explain your decision" });
type ReviewValues = z.infer<typeof reviewSchema>;

const DECISIONS = [
  ["agreed", "I agree with this risk category"],
  ["disagreed", "I disagree with this risk category"],
  ["needs_information", "More information is needed"],
] as const;

export function ReviewForm({ assessment }: { assessment: Assessment }) {
  const client = useQueryClient();
  const { register, handleSubmit, formState, watch } = useForm<ReviewValues>({ resolver: zodResolver(reviewSchema), defaultValues: { note: "" } });
  const save = useMutation({
    mutationFn: (v: ReviewValues) => api.post<Assessment>(`/assessments/${assessment.id}/review`, { decision: v.decision, note: v.note || null }),
    onSuccess: (a) => {
      client.setQueryData(["assessment", a.id], a);
      for (const key of ["dashboard", "assessments", "assessment-events", "alerts", "patients", "population"]) client.invalidateQueries({ queryKey: [key] });
      toast.success("Review saved");
    },
    onError: showError,
  });
  const decision = watch("decision");
  return (
    <form method="post" noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-4">
      <fieldset aria-describedby={formState.errors.decision && "decision-error"}>
        <legend className="mb-1.5 text-sm font-medium">Your clinical judgement</legend>
        <div className="divide-y rounded-md border">
          {DECISIONS.map(([value, label]) => (
            <label
              key={value}
              className="flex cursor-pointer items-center gap-2.5 px-3 py-2.5 text-sm transition-colors hover:bg-canvas has-checked:bg-teal-wash has-checked:font-medium"
            >
              <input type="radio" value={value} className="size-4 accent-teal" {...register("decision")} />
              {label}
            </label>
          ))}
        </div>
        {formState.errors.decision && (
          <p id="decision-error" role="alert" className="mt-1.5 text-sm text-high-ink">
            {formState.errors.decision.message}
          </p>
        )}
      </fieldset>
      <Field label="Clinical note" required={!!decision && decision !== "agreed"} error={formState.errors.note?.message}>
        {(p) => <Textarea {...p} {...register("note")} />}
      </Field>
      {assessment.category === "high" && <p className="text-xs text-muted">Saving a review also acknowledges this assessment’s alert.</p>}
      <Button type="submit" className="w-full" loading={save.isPending}>
        Save review
      </Button>
    </form>
  );
}

export function Review({ a }: { a: Assessment }) {
  const { can } = useAuth();
  return (
    <div className="p-4 text-sm">
      {a.review_status !== "pending" ? (
        <>
          <p className="font-medium">
            <ReviewLabel status={a.review_status} />
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {a.reviewed_by}
            {a.reviewed_at && `, ${formatTime(a.reviewed_at)}`}
          </p>
          {a.review_note && <p className="mt-3 border-l-2 pl-3 whitespace-pre-wrap">{a.review_note}</p>}
        </>
      ) : can("assessments:review") ? (
        <ReviewForm assessment={a} />
      ) : (
        <p className="text-muted">Waiting for a clinician to review.</p>
      )}
    </div>
  );
}

/** What people did with this assessment, from the audit log. */
export function AuditHistory({ id }: { id: string }) {
  const { data } = useAssessmentEvents(id);
  if (!data) return null;
  return (
    <div className="border-t p-4">
      <h3 className="mb-2 text-sm font-semibold">Audit history</h3>
      {data.length ? (
        <ol className="max-h-60 space-y-2.5 overflow-y-auto border-l pl-4 text-sm">
          {data.map((e) => (
            <li key={e.at + e.action} className="relative before:absolute before:top-1.5 before:-left-[1.28rem] before:size-2 before:rounded-full before:bg-teal">
              {actionName(e.action)}
              {e.decision && `: ${reviewText[e.decision].toLowerCase()}`}
              <span className="block text-xs text-muted">
                {e.actor ?? "System"}, {formatTime(e.at)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">Created with the demonstration data. Nobody has acted on it yet.</p>
      )}
    </div>
  );
}
