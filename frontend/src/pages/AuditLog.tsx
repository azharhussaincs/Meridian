import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { useSearchParams } from "react-router";
import { Outcome } from "@/components/Outcome";
import { Button } from "@/components/ui/button";
import { Async, EmptyState } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { PageHeader } from "@/components/ui/page";
import { Panel } from "@/components/ui/panel";
import { Pagination, TableFrame } from "@/components/ui/table";
import { api } from "@/services/api";
import type { AuditRow, Page } from "@/types/api";
import { actionName } from "@/utils/audit";
import { cn, formatTime, sentence } from "@/utils/format";

const SIZE = 25;
const PERIODS = [
  ["", "Any time"],
  ["1", "Last 24 hours"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
] as const;
const FILTERS = ["user_id", "action", "outcome", "days"];

/** What was acted on: the patient where there is one, otherwise the kind of item. */
const item = (e: AuditRow) => e.patient_mrn ?? (e.resource_type === "llm_summary" ? "AI text" : sentence(e.resource_type));

export default function AuditLog() {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const page = Number(params.get("page")) || 1;
  const set = (key: string, value: string) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (key !== "page") next.delete("page");
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const chosen = Object.fromEntries(FILTERS.map((k) => [k, get(k) || undefined]));
  const filters = useQuery({
    queryKey: ["audit", "filters"],
    queryFn: () => api.get<{ actions: string[]; actors: { id: string; name: string }[] }>("/audit/filters"),
  });
  const query = useQuery({
    queryKey: ["audit", page, chosen],
    queryFn: () => api.get<Page<AuditRow>>("/audit", { page, size: SIZE, ...chosen }),
    placeholderData: keepPreviousData,
  });
  const select = "w-auto min-w-40 max-sm:w-[calc(50%-0.25rem)] max-sm:min-w-0";
  return (
    <>
      <PageHeader title="Audit Logs" note="Read-only history of account activity, record access and clinical decisions." />
      <Panel>
        <search className="flex flex-wrap items-center gap-2 border-b p-4 sm:p-5">
          <Select aria-label="User" className={select} value={get("user_id")} onChange={(e) => set("user_id", e.target.value)}>
            <option value="">Any user</option>
            {filters.data?.actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Action" className={select} value={get("action")} onChange={(e) => set("action", e.target.value)}>
            <option value="">Any action</option>
            {filters.data?.actions.map((a) => (
              <option key={a} value={a}>
                {actionName(a)}
              </option>
            ))}
          </Select>
          <Select aria-label="Outcome" className={select} value={get("outcome")} onChange={(e) => set("outcome", e.target.value)}>
            <option value="">Any outcome</option>
            <option value="success">Success</option>
            <option value="denied">Denied</option>
            <option value="failed">Failed</option>
          </Select>
          <Select aria-label="Period" className={select} value={get("days")} onChange={(e) => set("days", e.target.value)}>
            {PERIODS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
          {FILTERS.some(get) && (
            <Button variant="ghost" onClick={() => setParams({}, { replace: true })}>
              Clear filters
            </Button>
          )}
          {query.data && (
            <span className="ml-auto text-sm text-muted" role="status">
              {query.data.total.toLocaleString()} entries
            </span>
          )}
        </search>
        <Async query={query} rows={12}>
          {(data) =>
            data.items.length ? (
              <>
                <TableFrame label="Audit log" stack className={cn("transition-opacity", query.isPlaceholderData && "opacity-50")}>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">User</th>
                      <th scope="col">Action</th>
                      <th scope="col">Patient or item</th>
                      <th scope="col">Outcome</th>
                      <th scope="col">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((e) => (
                      <tr key={e.id} className="hover:bg-canvas">
                        <th scope="row" className="font-normal whitespace-nowrap tabular-nums">
                          <time dateTime={e.created_at}>{formatTime(e.created_at)}</time>
                        </th>
                        <td data-label="User">{e.actor ?? <span className="text-muted">Not signed in</span>}</td>
                        <td data-label="Action" className="font-medium">
                          {actionName(e.action)}
                        </td>
                        <td data-label="Patient or item" className="tabular-nums">
                          {item(e)}
                        </td>
                        <td data-label="Outcome">
                          <Outcome good={e.outcome === "success"}>{sentence(e.outcome)}</Outcome>
                        </td>
                        <td data-label="Details">
                          <details className="max-w-80 text-xs text-muted">
                            <summary className="cursor-pointer py-1 text-sm font-medium text-teal-dark">Event details</summary>
                            <pre className="mt-2 max-w-full rounded-md bg-canvas p-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{JSON.stringify(e, null, 2)}</pre>
                          </details>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableFrame>
                <Pagination page={page} size={SIZE} total={data.total} onPage={(p) => set("page", String(p))} />
              </>
            ) : (
              <EmptyState icon={ClipboardList} title="No matching entries" />
            )
          }
        </Async>
      </Panel>
    </>
  );
}
