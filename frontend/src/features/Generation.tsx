import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { showError, waitLimit } from "@/hooks/useData";
import { api } from "@/services/api";
import type { LlmResult } from "@/types/api";

function useElapsed(start: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return Math.max(0, Math.floor((now - start) / 1000));
}

export function Retrieval() {
  const [start] = useState(Date.now);
  const seconds = useElapsed(start);
  return (
    <span>
      {seconds >= 20 ? "Retrieval is taking longer than usual" : "Retrieving source evidence"} · {seconds}s
    </span>
  );
}

export function Generation({ item }: { item: LlmResult<unknown> }) {
  const client = useQueryClient();
  const elapsed = useElapsed(Date.parse(item.created_at));
  const expired = elapsed * 1000 >= waitLimit;
  const check = () => {
    for (const key of [["ask-history"], ["llm", item.id], ["assessment"]]) void client.invalidateQueries({ queryKey: key });
  };
  const cancel = useMutation({
    mutationFn: () => api.post(`/ai/summaries/${item.id}/cancel`),
    onSuccess: check,
    onError: showError,
  });
  const phase =
    item.status === "queued" ? "Queued" : item.config?.chunks ? "Generating · partial output withheld for validation" : "Worker running · waiting for model output";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-teal-wash px-4 py-3 text-sm">
      <div className="min-w-36 flex-1">
        <strong>{expired ? "Automatic updates stopped after 15 minutes" : phase}</strong>
        <span aria-live="off" className="ml-2 tabular-nums">
          {Math.floor(elapsed / 60)}m {elapsed % 60}s
        </span>
        <p className="mt-1 text-xs">
          {elapsed >= 60 && "Taking longer than usual. "}You can leave this page. Cancellation discards unfinished output and closes a local stream at its next
          progress check.
        </p>
      </div>
      {expired && (
        <Button variant="secondary" size="sm" onClick={check}>
          Check status
        </Button>
      )}
      <Button variant="secondary" size="sm" loading={cancel.isPending} onClick={() => cancel.mutate()}>
        Cancel generation
      </Button>
    </div>
  );
}
