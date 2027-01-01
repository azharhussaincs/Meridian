import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FormActions, Input } from "@/components/ui/form";
import { Facts, Panel, PanelHeader } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import { showError } from "@/hooks/useData";
import { api } from "@/services/api";
import type { ModelMetrics, ModelRow, TrainingJob } from "@/types/api";
import { formatTime, sentence } from "@/utils/format";
import { three } from "./Performance";

export const InUse = ({ text }: { text: string }) => (
  <span className="ml-2 inline-flex items-center gap-1 rounded-sm bg-teal-wash px-1.5 py-px text-xs font-semibold text-teal-dark">
    <CircleCheck className="size-3" aria-hidden />
    {text}
  </span>
);

export function Algorithms({ m }: { m: ModelMetrics }) {
  return (
    <Panel>
      <PanelHeader title="Algorithms compared" note="The simplest one within one standard error of the best is used" />
      <TableFrame label="Algorithms compared">
        <thead>
          <tr>
            <th scope="col">Algorithm</th>
            <th scope="col" className="num">
              Cross-validated PR-AUC
            </th>
            <th scope="col" className="num">
              Validation ROC-AUC
            </th>
          </tr>
        </thead>
        <tbody>
          {m.metrics.model_comparison.map((c) => (
            <tr key={c.algorithm}>
              <th scope="row">
                {sentence(c.algorithm)}
                {c.algorithm === m.algorithm && <InUse text="Chosen" />}
              </th>
              <td className="num whitespace-nowrap">
                {three(c.cv_pr_auc)} ± {three(c.cv_standard_error)}
              </td>
              <td className="num">{three(c.validation_roc_auc)}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
    </Panel>
  );
}

export function DataSplit({ m }: { m: ModelMetrics }) {
  const { splits, split_method, seed } = m.training_data;
  return (
    <Panel>
      <PanelHeader title="Training data" note="Simulated patients. No patient appears in more than one part." />
      <TableFrame label="Training data">
        <thead>
          <tr>
            <th scope="col">Part</th>
            {["Encounters", "Patients", "Transfers"].map((h) => (
              <th key={h} scope="col" className="num">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(["train", "validation", "test"] as const).map((k) => (
            <tr key={k}>
              <th scope="row">{sentence(k)}</th>
              <td className="num">{splits[k].encounters}</td>
              <td className="num">{splits[k].patients}</td>
              <td className="num">{splits[k].events}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
      <div className="border-t p-4">
        <Facts
          items={[
            ["Split", sentence(split_method)],
            ["Random seed", seed],
            ["Predicts", sentence(m.outcome)],
          ]}
        />
      </div>
    </Panel>
  );
}

/** Every trained version. Choosing one shows its results in the other tabs. */
export function Versions({ m, models, onPick }: { m: ModelMetrics; models: ModelRow[]; onPick: (id: string) => void }) {
  return (
      <Panel>
        <PanelHeader title="Training history" note="Each version was tested on its own simulated cohort, so small differences between versions mean little" />
        <TableFrame label="Training history" stack>
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Trained</th>
              <th scope="col">Algorithm</th>
              <th scope="col" className="num">
                ROC-AUC
              </th>
              <th scope="col" className="num">
                PR-AUC
              </th>
              <th scope="col">
                <span className="sr-only">Results</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {models.map((v) => (
              <tr key={v.id}>
                <th scope="row" className="whitespace-nowrap">
                  {v.version}
                  {v.is_active && <InUse text="In use" />}
                </th>
                <td data-label="Trained" className="whitespace-nowrap">
                  {formatTime(v.created_at)}
                </td>
                <td data-label="Algorithm">{sentence(v.algorithm)}</td>
                <td data-label="ROC-AUC" className="num">
                  {three(v.roc_auc)}
                </td>
                <td data-label="PR-AUC" className="num">
                  {three(v.pr_auc)}
                </td>
                <td className="num">
                  {v.id === m.id ? (
                    <span className="text-xs text-muted">Shown now</span>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => onPick(v.id)} aria-label={`Show results of ${v.version}`}>
                      Show results
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      </Panel>
  );
}

const trainSchema = z.object({
  n_patients: z.string().refine((v) => /^\d+$/.test(v.trim()) && Number(v) >= 2000 && Number(v) <= 12000, "Enter a whole number from 2000 to 12000"),
});
export function TrainForm({ close }: { close: () => void }) {
  const client = useQueryClient();
  const { register, handleSubmit, formState } = useForm({ resolver: zodResolver(trainSchema), defaultValues: { n_patients: "6000" } });
  const train = useMutation({
    mutationFn: (v: { n_patients: string }) => api.post<TrainingJob>("/models/train", { n_patients: Number(v.n_patients) }),
    onSuccess: (job) => {
      client.setQueryData(["training-job"], job);
      client.invalidateQueries({ queryKey: ["training-job"] });
      close();
    },
    onError: showError,
  });
  return (
    <form method="post" noValidate onSubmit={handleSubmit((v) => train.mutate(v))} className="space-y-4 p-5">
      <Field label="Simulated patients" required hint="From 2000 to 12000" error={formState.errors.n_patients?.message}>
        {(p) => <Input inputMode="numeric" {...p} {...register("n_patients")} />}
      </Field>
      <FormActions>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" loading={train.isPending}>
          Start training
        </Button>
      </FormActions>
    </form>
  );
}
