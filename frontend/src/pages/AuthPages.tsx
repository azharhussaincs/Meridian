import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ArrowRight, ShieldCheck } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/feedback";
import { Field, Input, PasswordInput } from "@/components/ui/form";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/services/api";

function Shell({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} | Meridian Clinical Risk`;
  }, [title]);
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-2">
      <aside className="relative isolate hidden min-h-[44rem] flex-col overflow-hidden bg-[#001623] text-white lg:flex">
        <span className="absolute top-7 left-[9%] text-xs text-on-navy">Illustrative anatomy</span>
        <img
          src="/meridian-heart.webp"
          alt=""
          fetchPriority="high"
          width="1254"
          height="1254"
          className="absolute top-[9%] left-1/2 -z-10 h-[89%] w-full -translate-x-1/2 object-cover object-top [mask-image:linear-gradient(transparent,black_7%,black_62%,transparent_83%)]"
        />
        <div className="mt-auto bg-linear-to-t from-[#001523] via-[#001523]/90 to-transparent px-[9%] pt-16 pb-[7%]">
          <h2 className="text-[clamp(2rem,3vw,3.5rem)] leading-[1.12] font-semibold tracking-tighter">
            Clinical risk,
            <br />
            <span className="text-cyan">in context.</span>
          </h2>
          <p className="mt-4 max-w-[47ch] text-[clamp(.94rem,1.08vw,1.2rem)] leading-relaxed text-on-navy">
            Explore 48-hour ICU transfer risk alongside the observations and patient records behind each estimate.
          </p>
        </div>
      </aside>
      <main className="flex flex-col items-center justify-center px-6 py-10 sm:px-10">
        <div className="w-full max-w-[26rem]">
          <div className="mb-5 lg:mb-12 flex items-center gap-3">
            <img src="/icon.svg" alt="" width="46" height="46" />
            <span>
              <span className="block text-2xl leading-7 font-bold tracking-tighter">Meridian</span>
              <span className="block text-sm font-medium text-muted">Clinical Risk</span>
            </span>
          </div>
          <p className="mb-7 text-sm text-muted lg:hidden">Review records and explore the evidence behind 48-hour ICU transfer risk estimates.</p>
          <h1 className="text-[2rem] leading-tight font-semibold tracking-tighter">{title}</h1>
          {note && <p className="mt-2 text-muted">{note}</p>}
          <div className="mt-8">{children}</div>
          <p className="mt-8 flex items-start gap-2.5 border-t pt-5 text-xs leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-teal" aria-hidden />
            Research prototype with synthetic patients. Not a medical device or intended for clinical use.
          </p>
        </div>
      </main>
    </div>
  );
}

const email = z.email("Enter a valid email address");
const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your username or email address"),
  password: z.string().min(1, "Enter your password"),
  remember: z.boolean(),
});

export function Login() {
  const { user, login } = useAuth();
  const location = useLocation();
  const [failure, setFailure] = useState<string>();
  const { register, handleSubmit, formState } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: "", password: "", remember: false },
  });
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  if (user) return <Navigate to={from} replace />;
  const submit = handleSubmit(async (v) => {
    setFailure(undefined);
    await login(v.username, v.password, v.remember).catch((e: Error) => setFailure(e.message));
  });
  return (
    <Shell title="Sign in" note="Access your clinical workspace.">
      <form method="post" onSubmit={submit} noValidate className="space-y-5">
        {failure && (
          <div role="alert">
            <Notice tone="warning">{failure}</Notice>
          </div>
        )}
        <Field label="Username or email" required error={formState.errors.username?.message}>
          {(p) => (
            <Input
              className="h-12"
              placeholder="Enter username or email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              {...p}
              {...register("username")}
            />
          )}
        </Field>
        <Field label="Password" required error={formState.errors.password?.message}>
          {(p) => <PasswordInput className="h-12" placeholder="Enter password" autoComplete="current-password" enterKeyHint="go" {...p} {...register("password")} />}
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 accent-teal" {...register("remember")} />
            Remember me for 7 days
          </label>
          <Link to="/forgot-password" className="font-medium text-teal-dark hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="h-12 w-full text-base" loading={formState.isSubmitting}>
          {formState.isSubmitting ? (
            "Signing in"
          ) : (
            <>
              Sign in <ArrowRight aria-hidden />
            </>
          )}
        </Button>
        <p className="text-center text-xs text-muted">The audit log records sign-ins and access to patient records.</p>
      </form>
    </Shell>
  );
}

export function ForgotPassword() {
  const [sent, setSent] = useState<string>();
  const { register, handleSubmit, formState, setError } = useForm({
    resolver: zodResolver(z.object({ email })),
    defaultValues: { email: "" },
  });
  const submit = handleSubmit(async (v) => {
    try {
      setSent((await api.post<{ message: string }>("/auth/forgot-password", v)).message);
    } catch (e) {
      setError("email", { message: (e as Error).message });
    }
  });
  return (
    <Shell title="Reset your password" note={sent ? undefined : "Enter your email and we will send you a reset link."}>
      {sent ? (
        <div role="status">
          <Notice>{sent} The link works for 30 minutes.</Notice>
        </div>
      ) : (
        <form method="post" onSubmit={submit} noValidate className="space-y-5">
          <Field label="Email" required error={formState.errors.email?.message}>
            {(p) => (
              <Input
                type="email"
                className="h-12"
                placeholder="Enter username or email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                {...p}
                {...register("email")}
              />
            )}
          </Field>
          <Button type="submit" className="h-12 w-full text-base" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
      <Link to="/login" className="mt-5 flex items-center justify-center gap-1.5 text-sm font-medium text-teal-dark hover:underline">
        <ArrowLeft className="size-3.5" aria-hidden />
        Back to sign in
      </Link>
    </Shell>
  );
}

const resetSchema = z
  .object({ password: z.string().min(12, "Use at least 12 characters").max(200), confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords do not match" });

export function ResetPassword() {
  const navigate = useNavigate();
  // The token is in the fragment, which browsers never send to a server or in a referrer.
  const [token] = useState(() => window.location.hash.slice(1));
  const { register, handleSubmit, formState, setError } = useForm({
    resolver: zodResolver(resetSchema),
    defaultValues: { password: "", confirm: "" },
  });
  if (!token)
    return (
      <Shell title="Reset link incomplete" note="Open the full link from your email, or request a new one.">
        <Button asChild className="w-full">
          <Link to="/forgot-password">Request a new link</Link>
        </Button>
      </Shell>
    );
  const submit = handleSubmit(async (v) => {
    try {
      await api.post("/auth/reset-password", { token, password: v.password });
      navigate("/login", { replace: true });
    } catch (e) {
      setError("password", { message: (e as Error).message });
    }
  });
  return (
    <Shell title="Choose a new password" note="This signs you out everywhere else.">
      <form method="post" onSubmit={submit} noValidate className="space-y-5">
        <Field label="New password" required hint="At least 12 characters" error={formState.errors.password?.message}>
          {(p) => <PasswordInput className="h-11" autoComplete="new-password" {...p} {...register("password")} />}
        </Field>
        <Field label="Repeat new password" required error={formState.errors.confirm?.message}>
          {(p) => <PasswordInput className="h-11" autoComplete="new-password" {...p} {...register("confirm")} />}
        </Field>
        <Button type="submit" className="h-12 w-full text-base" loading={formState.isSubmitting}>
          Save new password
        </Button>
      </form>
    </Shell>
  );
}
