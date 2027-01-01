import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, FormActions, PasswordInput } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { api } from "@/services/api";

const schema = z
  .object({ current: z.string().min(1, "Enter your current password"), next: z.string().min(12, "Use at least 12 characters").max(200), confirm: z.string() })
  .refine((v) => v.next === v.confirm, { path: ["confirm"], message: "The passwords do not match" });

function Form({ close }: { close: () => void }) {
  const { register, handleSubmit, formState, setError } = useForm({ resolver: zodResolver(schema), defaultValues: { current: "", next: "", confirm: "" } });
  const { errors } = formState;
  const submit = handleSubmit((v) =>
    api
      .post("/auth/change-password", { current_password: v.current, new_password: v.next })
      .then(() => {
        toast.success("Password changed. Other devices were signed out.");
        close();
      })
      .catch((e: Error) => setError("current", { message: e.message })),
  );
  return (
    <form method="post" noValidate onSubmit={submit} className="space-y-4 p-5">
      <Field label="Current password" required error={errors.current?.message}>
        {(p) => <PasswordInput autoComplete="current-password" {...p} {...register("current")} />}
      </Field>
      <Field label="New password" required hint="At least 12 characters" error={errors.next?.message}>
        {(p) => <PasswordInput autoComplete="new-password" {...p} {...register("next")} />}
      </Field>
      <Field label="Repeat new password" required error={errors.confirm?.message}>
        {(p) => <PasswordInput autoComplete="new-password" {...p} {...register("confirm")} />}
      </Field>
      <FormActions>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" loading={formState.isSubmitting}>
          Change password
        </Button>
      </FormActions>
    </form>
  );
}

export const PasswordDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => (
  <Dialog open={open} onOpenChange={onOpenChange} title="Change password" description="You stay signed in here. Every other device is signed out.">
    <Form close={() => onOpenChange(false)} />
  </Dialog>
);
