import { lazy, type ReactNode, Suspense } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/ui/feedback";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/layouts/AppLayout";
import { ForgotPassword, Login, ResetPassword } from "@/pages/AuthPages";
import type { Permission } from "@/types/api";

const Dashboard = lazy(() => import("@/pages/Dashboard"));
const Patients = lazy(() => import("@/pages/Patients"));
const PatientProfile = lazy(() => import("@/pages/PatientProfile"));
const Assess = lazy(() => import("@/pages/Assess"));
const AssessmentPage = lazy(() => import("@/pages/AssessmentPage"));
const Copilot = lazy(() => import("@/pages/Copilot"));
const Analytics = lazy(() => import("@/pages/Analytics"));
const Models = lazy(() => import("@/pages/Models"));
const Users = lazy(() => import("@/pages/Users"));
const AuditLog = lazy(() => import("@/pages/AuditLog"));
const Settings = lazy(() => import("@/pages/Settings"));

function Signed({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pathname, search } = useLocation();
  return user ? children : <Navigate to="/login" replace state={{ from: pathname + search }} />;
}
/** Keeps links and bookmarks from earlier versions working. */
function Moved({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={to + search} replace />;
}
function Allowed({ needs, children }: { needs?: Permission; children: ReactNode }) {
  const { can } = useAuth();
  const { pathname } = useLocation();
  if (needs && !can(needs)) return <EmptyState title="You do not have access to this page">Your role does not include this permission. Ask an administrator if you need it.</EmptyState>;
  return (
    <ErrorBoundary key={pathname}>
      <Suspense fallback={<PageSkeleton />}>
        <div className="animate-fade">{children}</div>
      </Suspense>
    </ErrorBoundary>
  );
}

export function App() {
  const { status, retry } = useAuth();
  if (status === "loading")
    return (
      <div className="mx-auto max-w-5xl px-4 pt-24">
        <PageSkeleton label="Restoring your session" />
      </div>
    );
  if (status === "unreachable")
    return (
      <div className="pt-24">
        <ErrorState error={new Error("The server cannot be reached.")} retry={retry} />
      </div>
    );
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={<Signed><AppLayout /></Signed>}>
        <Route index element={<Allowed><Dashboard /></Allowed>} />
        <Route path="patients" element={<Allowed needs="patients:read"><Patients /></Allowed>} />
        <Route path="patients/:id" element={<Allowed needs="patients:read"><PatientProfile /></Allowed>} />
        <Route path="assess" element={<Allowed needs="assessments:run"><Assess /></Allowed>} />
        <Route path="assessments/:id" element={<Allowed needs="patients:read"><AssessmentPage /></Allowed>} />
        <Route path="copilot" element={<Allowed needs="ai:use"><Copilot /></Allowed>} />
        <Route path="insights" element={<Moved to="/copilot" />} />
        <Route path="analytics" element={<Allowed needs="analytics:read"><Analytics /></Allowed>} />
        <Route path="models" element={<Allowed needs="models:read"><Models /></Allowed>} />
        <Route path="users" element={<Allowed needs="users:manage"><Users /></Allowed>} />
        <Route path="audit" element={<Allowed needs="audit:read"><AuditLog /></Allowed>} />
        <Route path="settings" element={<Allowed needs="users:manage"><Settings /></Allowed>} />
        <Route path="admin" element={<Moved to="/users" />} />
        <Route path="*" element={<EmptyState title="Page not found" action={<Button asChild variant="secondary"><Link to="/">Go to the dashboard</Link></Button>} />} />
      </Route>
    </Routes>
  );
}
