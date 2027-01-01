import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { Outcome } from "@/components/Outcome";
import { Avatar } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState } from "@/components/ui/feedback";
import { Field, FormActions, Input, PasswordInput, SearchInput, Select } from "@/components/ui/form";
import { ConfirmDialog, Dialog } from "@/components/ui/overlay";
import { PageHeader } from "@/components/ui/page";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import { useAuth } from "@/hooks/useAuth";
import { showError } from "@/hooks/useData";
import { api } from "@/services/api";
import type { NewUser, RoleName, UserRow } from "@/types/api";
import { formatDate, formatRelative, sentence } from "@/utils/format";

const ROLES: { id: RoleName; can: string }[] = [
  { id: "admin", can: "Everything, including users, audit logs and model training" },
  { id: "clinician", can: "Records, assessments, clinical review and the AI copilot for permitted patients" },
  { id: "nurse", can: "Records, vital signs and assessments for permitted patients, without clinical review" },
  { id: "analyst", can: "Population analytics and model results, without patient records" },
];

const schema = z.object({
  full_name: z.string().trim().min(2, "Enter the person's name").max(120),
  email: z.email("Enter a valid email address"),
  username: z.string().trim().regex(/^([a-z0-9][a-z0-9._-]{2,31})?$/, "Use 3 to 32 lowercase letters, digits, dots, dashes or underscores"),
  title: z.string().trim().max(120),
  role: z.enum(["admin", "clinician", "nurse", "analyst"]),
  password: z.string().min(12, "Use at least 12 characters").max(200),
});
type Values = z.infer<typeof schema>;

function AddUser({ close }: { close: () => void }) {
  const client = useQueryClient();
  const { register, handleSubmit, formState, setError, watch } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: "", email: "", username: "", title: "", role: "clinician", password: "" },
  });
  const { errors } = formState;
  const save = useMutation({
    mutationFn: (v: Values) => api.post<UserRow>("/users", { ...v, username: v.username || null, title: v.title || null } satisfies NewUser),
    onSuccess: (u) => {
      for (const key of ["users", "audit"]) client.invalidateQueries({ queryKey: [key] });
      toast.success(`${u.full_name} can now sign in`);
      close();
    },
    onError: (e) => setError("email", { message: e.message }),
  });
  return (
    <form method="post" noValidate autoComplete="off" onSubmit={handleSubmit((v) => save.mutate(v))} className="grid gap-4 p-5 sm:grid-cols-2">
      <Field label="Full name" required error={errors.full_name?.message}>
        {(p) => <Input {...p} {...register("full_name")} />}
      </Field>
      <Field label="Job title" error={errors.title?.message}>
        {(p) => <Input {...p} {...register("title")} />}
      </Field>
      <Field label="Email" required error={errors.email?.message}>
        {(p) => <Input type="email" {...p} {...register("email")} />}
      </Field>
      <Field label="Username" hint="Optional. Can be used instead of the email address" error={errors.username?.message}>
        {(p) => <Input autoCapitalize="none" autoCorrect="off" spellCheck={false} {...p} {...register("username")} />}
      </Field>
      <Field label="Role" required hint={ROLES.find((r) => r.id === watch("role"))?.can}>
        {(p) => (
          <Select {...p} {...register("role")}>
            {ROLES.map((r) => (
              <option key={r.id} value={r.id}>
                {sentence(r.id)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="First password" required hint="At least 12 characters. They can change it after signing in" error={errors.password?.message}>
        {(p) => <PasswordInput autoComplete="new-password" {...p} {...register("password")} />}
      </Field>
      <div className="sm:col-span-2">
        <FormActions>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Add user
          </Button>
        </FormActions>
      </div>
    </form>
  );
}

interface Change {
  user: UserRow;
  body: { role?: RoleName; is_active?: boolean };
  text: string;
}
export default function Users() {
  const { user: me } = useAuth();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["users"], queryFn: () => api.get<UserRow[]>("/users") });
  const [adding, setAdding] = useState(false);
  const [change, setChange] = useState<Change>();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const term = search.trim().toLowerCase();
  const matches = (query.data ?? []).filter((u) =>
    (!role || role === u.role) && [u.full_name, u.username, u.email].some((value) => value?.toLowerCase().includes(term)),
  );
  const save = useMutation({
    mutationFn: (c: Change) => api.patch<UserRow>(`/users/${c.user.id}`, c.body),
    onSuccess: () => {
      for (const key of ["users", "audit"]) client.invalidateQueries({ queryKey: [key] });
      toast.success("User updated");
      setChange(undefined);
    },
    onError: showError,
  });
  const toggle = (u: UserRow) =>
    setChange({
      user: u,
      body: { is_active: !u.is_active },
      text: u.is_active ? `${u.full_name} will be signed out and cannot sign in again until you restore access.` : `${u.full_name} will be able to sign in again.`,
    });
  return (
    <>
      <PageHeader
        title="User Management"
        note="Manage roles and sign-in access. The audit log records every change."
        actions={
          <Button onClick={() => setAdding(true)}>
            <UserPlus aria-hidden />
            Add user
          </Button>
        }
      />
      <div className="space-y-5">
        <Panel>
          <search className="flex flex-wrap items-center gap-3 border-b p-4 sm:p-5">
            <SearchInput className="min-w-0 flex-1 basis-60 sm:max-w-sm" aria-label="Search user accounts" placeholder="Name, username or email" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Select className="w-auto" aria-label="Filter by role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All roles</option>
              {ROLES.map((r) => <option key={r.id} value={r.id}>{sentence(r.id)}</option>)}
            </Select>
            {query.data && <p className="ml-auto text-sm text-muted" role="status">{matches.length} of {query.data.length} accounts</p>}
          </search>
          <Async query={query}>
            {() => matches.length ? (
              <TableFrame label="Users" stack>
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th className="@min-[40rem]/table:@max-[55rem]/table:hidden" scope="col">Username</th>
                    <th scope="col">Role</th>
                    <th scope="col">Last sign-in</th>
                    <th scope="col">Access</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((u) => (
                    <tr key={u.id}>
                      <th scope="row">
                        <span className="flex items-center gap-3">
                          <Avatar name={u.full_name} />
                          <span className="min-w-0">
                            <span className="font-semibold">{u.full_name}</span>
                            {u.id === me?.id && <span className="text-muted"> (you)</span>}
                            <span className="block text-xs break-all text-muted">{u.email}</span>
                            <span className="hidden text-xs text-muted @min-[40rem]/table:@max-[55rem]/table:block">{u.username ?? "Email only"}</span>
                          </span>
                        </span>
                      </th>
                      <td data-label="Username" className="@min-[40rem]/table:@max-[55rem]/table:hidden!">{u.username ?? <span className="text-muted">Email only</span>}</td>
                      <td data-label="Role">
                        <Select
                          aria-label={`Role of ${u.full_name}`}
                          className="w-36"
                          value={u.role}
                          disabled={u.id === me?.id}
                          onChange={(e) => {
                            const role = e.target.value as RoleName;
                            setChange({ user: u, body: { role }, text: `${u.full_name} will become ${role}. This signs them out.` });
                          }}
                        >
                          {ROLES.map((r) => (
                            <option key={r.id} value={r.id}>
                              {sentence(r.id)}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td data-label="Last sign-in" className="whitespace-nowrap">
                        <span>
                          {u.last_sign_in_at ? sentence(formatRelative(u.last_sign_in_at)) : <span className="text-muted">Never</span>}
                          <span className="block text-xs text-muted">Added {formatDate(u.created_at)}</span>
                        </span>
                      </td>
                      <td data-label="Access">
                        <Outcome good={u.is_active}>{u.is_active ? "Active" : "Blocked"}</Outcome>
                      </td>
                      <td className="num">
                        {u.id !== me?.id && (
                          <Button size="sm" variant="secondary" onClick={() => toggle(u)}>
                            {u.is_active ? "Block access" : "Restore access"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
            ) : (
              <EmptyState title="No matching accounts" action={
                <Button variant="secondary" onClick={() => { setSearch(""); setRole(""); }}>Clear filters</Button>
              } />
            )}
          </Async>
        </Panel>
        <Panel>
          <PanelHeader title="Role permissions" note="Checked by the server on every request" />
          <dl className="-mt-px -ml-px grid sm:grid-cols-2 xl:grid-cols-4">
            {ROLES.map((r) => (
              <div key={r.id} className="border-t border-l p-5 text-sm">
                <dt className="font-semibold">{sentence(r.id)}</dt>
                <dd className="mt-2 leading-relaxed text-muted">{r.can}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
      <Dialog open={adding} onOpenChange={setAdding} title="Add user" description="The person can sign in at once with the password you set.">
        <AddUser close={() => setAdding(false)} />
      </Dialog>
      <ConfirmDialog
        open={!!change}
        onOpenChange={(o) => !o && setChange(undefined)}
        title="Change user access"
        description={change?.text}
        action={change?.body.role ? "Change role" : change?.body.is_active ? "Restore access" : "Block access"}
        danger={change?.body.is_active === false}
        pending={save.isPending}
        onConfirm={() => change && save.mutate(change)}
      />
    </>
  );
}
