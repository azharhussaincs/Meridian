import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Async, Notice, PageSkeleton } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { PageHeader } from "@/components/ui/page";
import { Tabs } from "@/components/ui/tabs";
import { DataQuality, Overview } from "@/features/models/Overview";
import { Baseline, Groups, Performance } from "@/features/models/Performance";
import { Drivers, ThresholdView } from "@/features/models/Thresholds";
import { Algorithms, DataSplit, TrainForm, Versions } from "@/features/models/Training";
import { useAuth } from "@/hooks/useAuth";
import { showError, useModelMetrics, useModels, useTrainingJob } from "@/hooks/useData";
import { api } from "@/services/api";
import { formatRelative } from "@/utils/format";

export default function Models() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const models = useModels();
  const job = useTrainingJob();
  const [picked, setPicked] = useState<string>();
  const [training, setTraining] = useState(false);
  const [activating, setActivating] = useState(false);
  const selected = models.data?.find((m) => m.id === picked) ?? models.data?.find((m) => m.is_active) ?? models.data?.[0];
  const metrics = useModelMetrics(selected?.id);
  const running = job.data?.status === "queued" || job.data?.status === "running";

  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) {
      client.invalidateQueries({ queryKey: ["models"] });
      if (job.data?.status === "succeeded") toast.success("Training finished. Review the new model before activating it.");
      else toast.error(job.data?.error ?? "Training failed");
    }
    wasRunning.current = running;
  }, [running, job.data, client]);

  const activate = useMutation({
    mutationFn: (id: string) => api.post(`/models/${id}/activate`),
    onSuccess: () => {
      for (const key of ["models", "model-metrics"]) client.invalidateQueries({ queryKey: [key] });
      setActivating(false);
      toast.success("New assessments now use this model");
    },
    onError: showError,
  });
  return (
    <>
      <PageHeader
        title="AI Model Intelligence"
        note="Explore model performance, training data and limitations."
        actions={
          <>
            {models.data && models.data.length > 0 && (
              <Select aria-label="Model version" className="w-64 max-w-full" value={selected?.id} onChange={(e) => setPicked(e.target.value)}>
                {models.data.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.version}
                    {m.is_active ? " (in use)" : ""}
                  </option>
                ))}
              </Select>
            )}
            {can("models:train") && selected && !selected.is_active && (
              <Button variant="secondary" onClick={() => setActivating(true)}>
                Use this model
              </Button>
            )}
            {can("models:train") && (
              <Button loading={running} onClick={() => setTraining(true)}>
                {running ? "Training" : "Train new model"}
              </Button>
            )}
          </>
        }
      />
      {running && job.data && (
        <div className="mb-5" role="status">
          <Notice>
            Training on {job.data.n_patients} simulated patients, started {formatRelative(job.data.created_at)}. The current model stays in use until someone activates the new one.
          </Notice>
        </div>
      )}
      <Notice tone="warning" className="mb-5">
        Results come from simulated patients only. Accuracy in real patients has not been established.
      </Notice>
      <Async query={metrics} skeleton={<PageSkeleton />}>
        {(m) => (
          <Tabs
            label="Model results"
            value={params.get("tab") ?? "overview"}
            onChange={(tab) => setParams({ tab }, { replace: true })}
            tabs={[
              { id: "overview", label: "Overview", content: <Overview m={m} /> },
              { id: "performance", label: "Evaluation curves", content: <Performance m={m} /> },
              { id: "thresholds", label: "Confusion matrix", content: <ThresholdView m={m} /> },
              { id: "drivers", label: "Main drivers", content: <Drivers m={m} /> },
              { id: "groups", label: "Patient groups", content: <Groups m={m} /> },
              {
                id: "comparison",
                label: "Comparisons",
                content: (
                  <div className="grid items-start gap-5 xl:grid-cols-2">
                    <Baseline m={m} />
                    <Algorithms m={m} />
                  </div>
                ),
              },
              {
                id: "data",
                label: "Training data",
                content: (
                  <div className="grid items-start gap-5 xl:grid-cols-2">
                    <DataSplit m={m} />
                    <DataQuality m={m} />
                  </div>
                ),
              },
              { id: "history", label: "Training history", count: models.data?.length, content: <Versions m={m} models={models.data ?? []} onPick={setPicked} /> },
            ]}
          />
        )}
      </Async>
      <Dialog open={training} onOpenChange={setTraining} title="Train a new model" description="Generates a new simulated cohort, then compares algorithms on it.">
        <TrainForm close={() => setTraining(false)} />
      </Dialog>
      <ConfirmDialog
        open={activating}
        onOpenChange={setActivating}
        title="Use this model for new assessments?"
        description="Saved assessments keep the model they were made with."
        action={`Use ${selected?.version}`}
        pending={activate.isPending}
        onConfirm={() => selected && activate.mutate(selected.id)}
      />
    </>
  );
}
