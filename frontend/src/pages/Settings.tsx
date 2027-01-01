import { BrainCircuit, Database, FileUp, LockKeyhole, RefreshCw, Server } from "lucide-react";
import { Outcome } from "@/components/Outcome";
import { Button } from "@/components/ui/button";
import { Async, Notice, PageSkeleton } from "@/components/ui/feedback";
import { PageHeader } from "@/components/ui/page";
import { Facts, Panel, PanelHeader, Stat, StatStrip } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import { useAiStatus, useSystemStatus } from "@/hooks/useData";
import { formatClock, sentence } from "@/utils/format";

const yes = (v: boolean) => (v ? "Yes" : "No");

export default function Settings() {
  const query = useSystemStatus();
  const ai = useAiStatus();
  return (
    <>
      <PageHeader
        title="System Settings"
        note="Read-only configuration · Updates to the server environment take effect after restart."
        actions={
          <Button
            variant="secondary"
            loading={query.isFetching}
            onClick={() => {
              void query.refetch();
              void ai.refetch();
            }}
          >
            {!query.isFetching && <RefreshCw aria-hidden />}
            Check again
          </Button>
        }
      />
      <Async query={query} skeleton={<PageSkeleton />}>
        {(s) => {
          const r = s.records;
          return (
            <div className="space-y-5">
              {s.demo_admin_password_in_use && (
                <Notice tone="warning">
                  The administrator password is publicly known. Change it in the account menu before allowing access outside the demonstration.
                </Notice>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-surface px-5 py-4">
                <div>
                  <h2 className="font-semibold">AI generation</h2>
                  <p className="mt-1 text-sm text-muted">
                    {ai.isError
                      ? "Provider check failed"
                      : !ai.data
                        ? "Checking provider…"
                        : ai.data.generative
                          ? `${ai.data.model} available via ${ai.data.provider} · ${ai.data.external ? "External provider" : "Local processing"}. Availability does not verify a completed answer.`
                          : ai.data.notice || "Generation unavailable. Record retrieval is still available."}
                  </p>
                </div>
                <p className="text-xs font-medium text-muted">Frontend build · Meridian 2026.12.31-r2</p>
              </div>
              <Panel>
                <PanelHeader
                  title={
                    <>
                      <Server className="size-5 text-teal" aria-hidden /> Service health
                    </>
                  }
                  note={`${s.services.filter((service) => service.ok).length} of ${s.services.length} services working`}
                  action={<span className="text-sm text-muted">Checked at {formatClock(s.checked_at)}</span>}
                />
                <TableFrame label="Services" stack>
                  <thead>
                    <tr>
                      <th scope="col">Service</th>
                      <th scope="col">State</th>
                      <th scope="col">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.services.map((v) => (
                      <tr key={v.name}>
                        <th scope="row">
                          <span className="font-medium">{v.name}</span>
                        </th>
                        <td data-label="State">
                          <Outcome good={v.ok}>{v.ok ? "Working" : "Not available"}</Outcome>
                        </td>
                        <td data-label="Detail" className="text-muted">
                          {v.note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableFrame>
              </Panel>
              <div>
                <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold tracking-tight">
                  <Database className="size-5 text-teal" aria-hidden />
                  System activity
                </h2>
                <StatStrip>
                  <Stat label="Patients" value={r.patients} />
                  <Stat label="Documents" value={r.documents} />
                  <Stat label="Assessments" value={r.assessments} />
                  <Stat label="AI texts" value={r.ai_texts} />
                  <Stat label="Audit entries" value={r.audit_events} />
                  <Stat label="Signed-in sessions" value={r.active_sessions} note={`${r.users} accounts`} />
                </StatStrip>
              </div>
              <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
                <Panel>
                  <PanelHeader
                    title={
                      <>
                        <LockKeyhole className="size-5 text-teal" aria-hidden /> Security
                      </>
                    }
                  />
                  <div className="p-4">
                    <Facts
                      items={[
                        ["Environment", sentence(s.environment)],
                        ["Access token lifetime", `${s.security.access_token_minutes} minutes`],
                        ["Remembered sign-in", `${s.security.refresh_token_days} days`],
                        ["Sign-in attempts allowed", `${s.security.login_attempts_per_minute} per minute`],
                        ["Cookies need HTTPS", yes(s.security.cookie_secure)],
                        ["Password reset email", s.security.email_configured ? "Configured" : "Not configured"],
                      ]}
                    />
                  </div>
                </Panel>
                <Panel>
                  <PanelHeader
                    title={
                      <>
                        <BrainCircuit className="size-5 text-teal" aria-hidden /> Artificial intelligence
                      </>
                    }
                  />
                  <div className="p-4">
                    <Facts
                      items={[
                        ["Language model provider", s.ai.setting],
                        ["Record text may leave this server", yes(s.ai.external_allowed)],
                        ["Search model", s.ai.embedding_model],
                        ["Requests allowed", `${s.ai.requests_per_minute} per minute and user`],
                      ]}
                    />
                  </div>
                </Panel>
                <Panel>
                  <PanelHeader
                    title={
                      <>
                        <FileUp className="size-5 text-teal" aria-hidden /> Document upload
                      </>
                    }
                  />
                  <div className="p-4">
                    <Facts
                      items={[
                        ["Largest file", `${s.uploads.max_mb} MB`],
                        ["File types", s.uploads.types.join(", ")],
                      ]}
                    />
                  </div>
                </Panel>
              </div>
            </div>
          );
        }}
      </Async>
    </>
  );
}
