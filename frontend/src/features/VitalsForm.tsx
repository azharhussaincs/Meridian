import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/feedback";
import { Field, FormActions, Input } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { api } from "@/services/api";

const measure = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(1, "Enter a value")
    .refine((v) => Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max, `Enter a value from ${min} to ${max}`);

export const vitalsSchema = z
  .object({
    observed_at: z
      .string()
      .min(1, "Enter a time")
      .refine((v) => new Date(v).getTime() <= Date.now(), "The time cannot be in the future"),
    heart_rate: measure(20, 250),
    respiratory_rate: measure(4, 70),
    systolic_bp: measure(40, 280),
    diastolic_bp: measure(20, 180),
    spo2: measure(50, 100),
    temperature: measure(30, 43),
    supplemental_oxygen: z.boolean(),
    altered_consciousness: z.boolean(),
  })
  .refine((v) => Number(v.diastolic_bp) < Number(v.systolic_bp), { path: ["diastolic_bp"], message: "Must be lower than systolic" });
type Values = z.infer<typeof vitalsSchema>;

const FIELDS = [
  ["heart_rate", "Heart rate (/min)"],
  ["respiratory_rate", "Respiratory rate (/min)"],
  ["systolic_bp", "Systolic pressure (mmHg)"],
  ["diastolic_bp", "Diastolic pressure (mmHg)"],
  ["spo2", "Oxygen saturation (%)"],
  ["temperature", "Temperature (°C)"],
] as const;
const localNow = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function Form({ patientId, close }: { patientId: string; close: () => void }) {
  const client = useQueryClient();
  const { register, handleSubmit, formState } = useForm<Values>({
    resolver: zodResolver(vitalsSchema),
    defaultValues: { observed_at: localNow(), heart_rate: "", respiratory_rate: "", systolic_bp: "", diastolic_bp: "", spo2: "", temperature: "", supplemental_oxygen: false, altered_consciousness: false },
  });
  const save = useMutation({
    mutationFn: (v: Values) =>
      api.post(`/patients/${patientId}/vitals`, { ...v, ...Object.fromEntries(FIELDS.map(([k]) => [k, Number(v[k])])), observed_at: new Date(v.observed_at).toISOString() }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["patient", patientId] });
      toast.success("Vital signs recorded. Run a new assessment to include them.");
      close();
    },
  });
  return (
    <form method="post" noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-4 p-5">
      {save.error && (
        <div role="alert">
          <Notice tone="warning">{save.error.message}</Notice>
        </div>
      )}
      <Field label="Time observed" required error={formState.errors.observed_at?.message}>
        {(p) => <Input type="datetime-local" {...p} {...register("observed_at")} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(([key, label]) => (
          <Field key={key} label={label} required error={formState.errors[key]?.message}>
            {(p) => <Input inputMode="decimal" autoComplete="off" {...p} {...register(key)} />}
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-base">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-teal" {...register("supplemental_oxygen")} />
          On supplemental oxygen
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="size-4 accent-teal" {...register("altered_consciousness")} />
          New confusion or reduced consciousness
        </label>
      </div>
      <FormActions>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Record vital signs
        </Button>
      </FormActions>
    </form>
  );
}

export function VitalsForm({ patientId, open, onOpenChange }: { patientId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Record vital signs">
      <Form patientId={patientId} close={() => onOpenChange(false)} />
    </Dialog>
  );
}
