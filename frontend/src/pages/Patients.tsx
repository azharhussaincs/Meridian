import { historical, predictionWindow } from "@/utils/window";
import { Ellipsis, FileCheck2, SlidersHorizontal, HeartPulse, MessageSquareText, Plus, UserRound, Users, X } from "lucide-react";
import { type MouseEvent, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { AdmissionLabel, Avatar, ReviewLabel, RiskCell } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState, LoadingRows } from "@/components/ui/feedback";
import { SearchInput, Select } from "@/components/ui/form";
import { Menu, type MenuItem } from "@/components/ui/overlay";
import { PageHeader } from "@/components/ui/page";
import { Panel } from "@/components/ui/panel";
import { type Order, Pagination, SortHeader, TableFrame } from "@/components/ui/table";
import { PatientForm } from "@/features/PatientForm";
import { useAuth } from "@/hooks/useAuth";
import { useClinicians, useDashboard, useDiagnoses, usePatients } from "@/hooks/useData";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import type { PatientRow } from "@/types/api";
import { cn, formatDate, formatRelative, sentence } from "@/utils/format";

/** Less important columns leave first when the table is narrow. They stay on the patient profile. */
const HIDE = {
  status: "@min-[40rem]/table:@max-[55rem]/table:hidden!",
  age: "@max-[67rem]/table:hidden!",
  assessed: "@min-[40rem]/table:@max-[57rem]/table:hidden!",
  clinician: "@max-[83rem]/table:hidden!",
};
const COLUMNS: { label: string; sort?: string; first?: Order; className?: string }[] = [
  { label: "Patient", sort: "name", first: "asc" },
  { label: "Age and sex", sort: "age", first: "desc", className: HIDE.age },
  { label: "Primary diagnosis" },
  { label: "Status", className: HIDE.status },
  { label: "Risk within 48 h", sort: "risk", first: "desc" },
  { label: "Latest assessment", sort: "last_assessment", first: "desc", className: HIDE.assessed },
  { label: "Assigned clinician", className: HIDE.clinician },
];
const RISKS = [
  { value: "", label: "All patients", count: "total" },
  { value: "high", label: "High risk", count: "high" },
  { value: "moderate", label: "Moderate", count: "moderate" },
  { value: "low", label: "Low", count: "low" },
  { value: "none", label: "Not assessed", count: "unassessed" },
] as const;
const SIZES = [20, 50, 100];

/** Filters, sort and page live in the address, so a view can be bookmarked or shared. */
function useRegistry() {
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? "";
  const set = (changes: Record<string, string>, keepPage = false) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (!keepPage) next.delete("page");
        for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
        return next;
      },
      { replace: true },
    );
  const size = Number(get("size"));
  return {
    set,
    reset: () => setParams({}, { replace: true }),
    q: get("q"),
    category: get("category"),
    status: get("status"),
    clinician: get("clinician"),
    diagnosis: get("diagnosis"),
    sort: get("sort") || "risk",
    order: (get("order") || "desc") as Order,
    page: Number(get("page")) || 1,
    size: SIZES.includes(size) ? size : SIZES[0]!,
  };
}

function Row({ p }: { p: PatientRow }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const state = { registry: useLocation().search };
  const items: MenuItem[] = [{ label: "Open clinical workspace", icon: UserRound, onSelect: () => navigate(`/patients/${p.id}`, { state }) }];
  if (p.last_assessment_id) items.push({ label: "Open latest assessment", icon: FileCheck2, onSelect: () => navigate(`/assessments/${p.last_assessment_id}`) });
  if (can("assessments:run")) items.push({ label: "Assess risk", icon: HeartPulse, onSelect: () => navigate(`/assess?patient=${p.id}`) });
  if (can("ai:use")) items.push({ label: "Ask the AI Copilot", icon: MessageSquareText, onSelect: () => navigate(`/copilot?patient=${p.id}`) });
  // The name is the real link. Clicking elsewhere on the row is a shortcut for mouse users.
  const open = (e: MouseEvent) => {
    if (!(e.target as HTMLElement).closest("a, button, [role=menu]") && e.currentTarget.contains(e.target as Node) && !getSelection()?.toString())
      navigate(`/patients/${p.id}`, { state });
  };
  return (
    <tr data-active onClick={open} className="cursor-pointer">
      <th scope="row" className="@min-[40rem]/table:min-w-32 [overflow-wrap:anywhere]">
        <span className="flex items-center gap-3 @max-[40rem]/table:pr-8">
          <span className="@min-[40rem]/table:@max-[55rem]/table:hidden"><Avatar name={p.full_name} /></span>
          <span>
            <Link state={state} to={`/patients/${p.id}`} className="font-semibold hover:text-teal-dark hover:underline">
              {p.full_name}
            </Link>
            <span className="hidden text-xs text-muted @min-[40rem]/table:@max-[55rem]/table:block">{sentence(p.admission_status)}</span>
            <span className="block text-xs text-muted tabular-nums">
              {p.mrn}
              <span className="@min-[67rem]/table:hidden">
                , {p.age}, {p.sex}
              </span>
            </span>
          </span>
        </span>
      </th>
      <td data-label="Age and sex" className={cn(HIDE.age, "whitespace-nowrap tabular-nums")}>
        {p.age}, {p.sex}
      </td>
      <td data-label="Diagnosis" className="@min-[40rem]/table:min-w-28 [overflow-wrap:anywhere]">
        {p.primary_diagnosis ?? <span className="text-muted">Not recorded</span>}
      </td>
      <td data-label="Status" className={cn(HIDE.status,"whitespace-nowrap")}>
        <AdmissionLabel status={p.admission_status} />
      </td>
      <td data-label="Risk" className="whitespace-nowrap">
        <RiskCell category={p.risk_category} probability={p.risk_probability} />
        {historical(p) && (
          <span className="block text-xs font-medium text-muted" title={predictionWindow(p.last_assessment_at!)}>
            Historical · {formatDate(p.last_assessment_at!)}
          </span>
        )}
      </td>
      <td data-label="Latest assessment" className={cn(HIDE.assessed, "whitespace-nowrap")}>
        {p.last_assessment_at ? (
          <span>
            <span title={formatDate(p.last_assessment_at)}>{sentence(formatRelative(p.last_assessment_at))}</span>
            {p.review_status && (
              <span className="mt-0.5 block text-xs">
                <ReviewLabel status={p.review_status} />
              </span>
            )}
          </span>
        ) : (
          <span className="text-muted">Never</span>
        )}
      </td>
      <td data-label="Clinician" className={cn(HIDE.clinician, "whitespace-nowrap")}>
        {p.assigned_clinician?.full_name ?? <span className="text-muted">Not assigned</span>}
      </td>
      <td className="@min-[40rem]/table:w-px">
        <span className="flex items-center gap-1 whitespace-nowrap @max-[40rem]/table:w-full @max-[40rem]/table:justify-between">
          <Button variant="ghost" size="sm" asChild className="text-teal-dark">
            <Link aria-label={`Open record for ${p.full_name}`} state={state} to={`/patients/${p.id}`}>
              Open record
            </Link>
          </Button>
          <Menu
            items={items}
            trigger={
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${p.full_name}`}>
                <Ellipsis />
              </Button>
            }
          />
        </span>
      </td>
    </tr>
  );
}

export default function Patients() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const r = useRegistry();
  const [adding, setAdding] = useState(false);
  const [showFilters, setShowFilters] = useState(!!(r.diagnosis || r.status || r.clinician));
  const [text, setText] = useState(r.q);
  const typed = useDebouncedValue(text.trim(), 250);
  const clinicians = useClinicians();
  const diagnoses = useDiagnoses();
  const counts = useDashboard().data?.risk_distribution;
  useEffect(() => {
    if (typed !== r.q) r.set({ q: typed });
  }, [typed]);

  const query = usePatients({
    q: r.q || undefined,
    category: r.category || undefined,
    status: r.status || undefined,
    clinician_id: r.clinician || undefined,
    diagnosis: r.diagnosis || undefined,
    sort: r.sort,
    order: r.order,
    page: r.page,
    size: r.size,
  });
  const filtered = !!(r.q || r.category || r.status || r.clinician || r.diagnosis);
  const clear = () => {
    setText("");
    r.reset();
  };
  return (
    <>
      <PageHeader
        title="Patient Registry"
        note="Find patient records and compare the latest 48-hour ICU transfer risk estimates."
        actions={
          can("patients:write") && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              Add patient
            </Button>
          )
        }
      />
      <Panel>
        <div role="group" aria-label="Risk category" className="flex overflow-x-auto border-b px-2 [scrollbar-width:thin]">
          {RISKS.map((c) => (
            <button
              key={c.value}
              type="button"
              aria-pressed={r.category === c.value}
              onClick={() => r.set({ category: c.value })}
              className="group relative flex-none px-3.5 py-4 text-sm font-semibold whitespace-nowrap text-muted transition-colors -outline-offset-2 after:absolute after:inset-x-3 after:bottom-0 after:border-b-2 after:border-transparent hover:text-ink aria-pressed:text-teal-dark aria-pressed:after:border-teal"
            >
              {c.label}
              {counts && (
                <span className="ml-2 rounded-full bg-sunken px-2 py-0.5 text-xs font-medium tabular-nums group-aria-pressed:bg-teal-wash group-aria-pressed:text-teal-dark">
                  {counts[c.count]}
                </span>
              )}
            </button>
          ))}
        </div>
        <search className="flex flex-wrap items-center gap-3 border-b p-4 sm:px-5">
          <SearchInput
            className="min-w-0 flex-1 basis-44 sm:basis-60 sm:max-lg:basis-full lg:mr-auto lg:max-w-lg"
            aria-label="Filter by name, number or diagnosis"
            placeholder="Patient name, ID or diagnosis"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            className="sm:hidden"
            variant="secondary"
            size="icon"
            aria-label="Filters"
            aria-expanded={showFilters}
            aria-controls="registry-filters"
            onClick={() => setShowFilters(!showFilters)}
          >
            <SlidersHorizontal aria-hidden />
          </Button>
          <div id="registry-filters" className={cn("contents", !showFilters && "max-sm:hidden")}>
            <Select
              aria-label="Primary diagnosis"
              className="w-auto max-w-60 max-sm:flex-1 max-sm:basis-full max-sm:max-w-none"
              value={r.diagnosis}
              onChange={(e) => r.set({ diagnosis: e.target.value })}
            >
              <option value="">Any diagnosis</option>
              {diagnoses.data?.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </Select>
            <Select aria-label="Admission status" className="w-auto min-w-0 max-sm:flex-1" value={r.status} onChange={(e) => r.set({ status: e.target.value })}>
              <option value="">Any status</option>
              <option value="inpatient">Inpatient</option>
              <option value="outpatient">Outpatient</option>
              <option value="discharged">Discharged</option>
            </Select>
            <Select
              aria-label="Assigned clinician"
              className="w-auto min-w-0 max-sm:flex-1"
              value={r.clinician}
              onChange={(e) => r.set({ clinician: e.target.value })}
            >
              <option value="">Any clinician</option>
              {clinicians.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name}
                </option>
              ))}
            </Select>
          </div>
          {filtered && (
            <Button variant="ghost" size="sm" onClick={clear}>
              <X aria-hidden />
              Clear filters
            </Button>
          )}
        </search>
        <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2 text-xs text-muted">
          <span role="status" className="mr-auto font-medium">
            {query.isFetching
              ? "Updating results…"
              : query.data
                ? `${query.data.total} matching patient${query.data.total === 1 ? "" : "s"}`
                : "Results unavailable"}
          </span>
          {Object.entries({
            q: r.q,
            category: r.category,
            diagnosis: r.diagnosis,
            status: r.status,
            clinician: clinicians.data?.find((c) => c.id === r.clinician)?.full_name,
          }).map(
            ([key, val]) =>
              val && (
                <button
                  key={key}
                  aria-label={`Remove ${val} filter`}
                  className="inline-flex min-h-7 max-w-full items-center gap-2 rounded-md bg-teal-wash px-2 text-left text-teal-dark"
                  onClick={() => {
                    if (key === "q") setText("");
                    r.set({ [key]: "" });
                  }}
                >
                  {val}
                  <X className="size-3 shrink-0" aria-hidden />
                </button>
              ),
          )}
        </div>
        <Async query={query} skeleton={<LoadingRows rows={12} />}>
          {(data) =>
            !data.items.length ? (
              <EmptyState icon={Users} title={filtered ? "No patients match these filters" : "No patients on your list yet"}>
                {filtered ? "Try a shorter name, or remove a filter." : undefined}
              </EmptyState>
            ) : (
              <>
                <TableFrame label="Patient registry" stack className={cn("registry transition-opacity", query.isPlaceholderData && "opacity-50")}>
                  <thead>
                    <tr>
                      {COLUMNS.map((c) =>
                        c.sort ? (
                          <SortHeader
                            key={c.label}
                            label={c.label}
                            className={c.className}
                            active={c.sort === r.sort}
                            order={r.order}
                            onSort={() => r.set({ sort: c.sort!, order: c.sort === r.sort ? (r.order === "asc" ? "desc" : "asc") : c.first! })}
                          />
                        ) : (
                          <th key={c.label} scope="col" className={c.className}>
                            {c.label}
                          </th>
                        ),
                      )}
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((p) => (
                      <Row key={p.id} p={p} />
                    ))}
                  </tbody>
                </TableFrame>
                <Pagination
                  page={r.page}
                  size={r.size}
                  total={data.total}
                  onPage={(page) => r.set({ page: String(page) }, true)}
                  sizes={SIZES}
                  onSize={(size) => r.set({ size: String(size) })}
                />
              </>
            )
          }
        </Async>
      </Panel>
      <PatientForm open={adding} onOpenChange={setAdding} onSaved={(p) => navigate(`/patients/${p.id}`)} />
    </>
  );
}
