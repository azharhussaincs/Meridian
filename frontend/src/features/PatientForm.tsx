import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/feedback";
import { Field, FormActions, Input, Select } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { useClinicians } from "@/hooks/useData";
import { ApiError, api } from "@/services/api";
import type { PatientRow } from "@/types/api";

export function ageOn(birth: string, today = new Date()) {
  const [y = 0, m = 0, d = 0] = birth.split("-").map(Number);
  const beforeBirthday = today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d);
  return today.getFullYear() - y - (beforeBirthday ? 1 : 0);
}

const name = (label: string) => z.string().trim().min(1, `Enter a ${label}`).max(80, "Use at most 80 characters");
export const patientSchema = z.object({
  given_name: name("given name"),
  family_name: name("family name"),
  birth_date: z
    .string()
    .min(1, "Enter a date of birth")
    .refine((v) => ageOn(v) >= 18 && ageOn(v) <= 120, "The patient must be between 18 and 120 years old"),
  sex: z.enum(["female", "male"], "Choose a sex"),
  admission_status: z.enum(["inpatient", "outpatient", "discharged"]),
  primary_diagnosis: z.string().trim().max(200, "Use at most 200 characters"),
  assigned_clinician_id: z.string(),
});
type Values = z.infer<typeof patientSchema>;

export function PatientForm({ patient, open, onOpenChange, onSaved }: { patient?: PatientRow; open: boolean; onOpenChange: (open: boolean) => void; onSaved?: (p: PatientRow) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={patient ? "Edit patient details" : "Add patient"}>
      <Form patient={patient} close={() => onOpenChange(false)} onSaved={onSaved} />
    </Dialog>
  );
}

function Form({ patient, close, onSaved }: { patient?: PatientRow; close: () => void; onSaved?: (p: PatientRow) => void }) {
  const client = useQueryClient();
  const clinicians = useClinicians();
  const { register, handleSubmit, formState, setError } = useForm<Values>({
    resolver: zodResolver(patientSchema),
    values: {
      given_name: patient?.given_name ?? "",
      family_name: patient?.family_name ?? "",
      birth_date: patient?.birth_date ?? "",
      sex: patient?.sex ?? ("" as Values["sex"]),
      admission_status: patient?.admission_status ?? "inpatient",
      primary_diagnosis: patient?.primary_diagnosis ?? "",
      assigned_clinician_id: patient?.assigned_clinician?.id ?? "",
    },
    resetOptions: { keepDirtyValues: true },
  });
  const save = useMutation({
    mutationFn: (v: Values) => {
      const body = { ...v, primary_diagnosis: v.primary_diagnosis || null, assigned_clinician_id: v.assigned_clinician_id || null };
      return patient ? api.put<PatientRow>(`/patients/${patient.id}`, body) : api.post<PatientRow>("/patients", body);
    },
    onSuccess: (saved) => {
      for (const key of ["patients", "dashboard"]) client.invalidateQueries({ queryKey: [key] });
      client.invalidateQueries({ queryKey: ["patient", saved.id] });
      toast.success(patient ? "Patient details saved" : `${saved.full_name} added as ${saved.mrn}`);
      close();
      onSaved?.(saved);
    },
    onError: (e) => {
      if (e instanceof ApiError) for (const f of e.fields) setError(f.field as keyof Values, { message: f.message });
    },
  });
  const e = formState.errors;
  return (
    <form method="post" noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-4 p-5">
      {!patient && <Notice>Enter synthetic information only. Never enter details of a real person.</Notice>}
      {save.error && !(save.error instanceof ApiError && save.error.fields.length) && (
        <div role="alert">
          <Notice tone="warning">{save.error.message}</Notice>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Given name" required error={e.given_name?.message}>
          {(p) => <Input autoComplete="off" {...p} {...register("given_name")} />}
        </Field>
        <Field label="Family name" required error={e.family_name?.message}>
          {(p) => <Input autoComplete="off" {...p} {...register("family_name")} />}
        </Field>
        <Field label="Date of birth" required error={e.birth_date?.message}>
          {(p) => <Input type="date" autoComplete="off" {...p} {...register("birth_date")} />}
        </Field>
        <Field label="Sex" required error={e.sex?.message} hint="The model uses sex as recorded at birth">
          {(p) => (
            <Select {...p} {...register("sex")}>
              <option value="">Choose</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </Select>
          )}
        </Field>
        <Field label="Admission status" required error={e.admission_status?.message}>
          {(p) => (
            <Select {...p} {...register("admission_status")}>
              <option value="inpatient">Inpatient</option>
              <option value="outpatient">Outpatient</option>
              <option value="discharged">Discharged</option>
            </Select>
          )}
        </Field>
        <Field label="Assigned clinician" error={e.assigned_clinician_id?.message}>
          {(p) => (
            <Select {...p} {...register("assigned_clinician_id")}>
              <option value="">Not assigned</option>
              {clinicians.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Primary diagnosis" className="sm:col-span-2" error={e.primary_diagnosis?.message}>
          {(p) => <Input autoComplete="off" {...p} {...register("primary_diagnosis")} />}
        </Field>
      </div>
      <FormActions>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          {patient ? "Save changes" : "Add patient"}
        </Button>
      </FormActions>
    </form>
  );
}
