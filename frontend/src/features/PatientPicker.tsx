import { historical } from "@/utils/window";
import { ChevronLeft, ChevronRight, Users } from "lucide-react";
import { useState } from "react";
import { Avatar, RiskBadge } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Async, EmptyState } from "@/components/ui/feedback";
import { SearchInput, Select } from "@/components/ui/form";
import { Panel } from "@/components/ui/panel";
import { usePatients } from "@/hooks/useData";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn, percent } from "@/utils/format";

const PAGE_SIZE = 15;

interface PickerProps {
  onPick: (id: string) => void;
  picked?: string;
  className?: string;
}

/** Keep the selection explicit. During a search, the previous results must not be selectable. */
export function PatientPicker({ onPick, picked, className }: PickerProps) {
  const [text, setText] = useState("");
  const [sort, setSort] = useState("risk");
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(text.trim(), 200);
  const query = usePatients({ q, page, size: PAGE_SIZE, sort, order: sort === "name" ? "asc" : "desc" });
  const updating = query.isPlaceholderData || text.trim() !== q;
  const data = query.data;
  const start = (page - 1) * PAGE_SIZE;
  return (
    <Panel className={cn("@container/picker flex min-h-0 flex-col", className)}>
      <div className="space-y-3 border-b px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h2 className="text-lg font-semibold tracking-tight">Select patient</h2>
          <Select
            aria-label="Patient order"
            value={sort}
            onChange={(e) => {
              setPage(1);
              setSort(e.target.value);
            }}
            className="h-8 w-auto border-transparent py-0 pl-1.5 text-xs font-medium text-teal-dark"
          >
            <option value="risk">Highest risk</option>
            <option value="name">Name A–Z</option>
            <option value="last_assessment">Last assessed</option>
          </Select>
        </div>
        <SearchInput
          maxLength={100}
          aria-label="Find a patient"
          placeholder="Name, ID or diagnosis"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPage(1);
          }}
        />
      </div>
      <Async query={query} rows={6}>
        {(results) =>
          results.items.length ? (
            <ul
              key={`${results.page}-${sort}-${q}`}
              aria-busy={updating}
              className={cn("min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain transition-opacity [scrollbar-width:thin]", updating && "opacity-50")}
            >
              {results.items.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => onPick(p.id)}
                    aria-pressed={p.id === picked}
                    className="group flex w-full items-center gap-3 border-l-[3px] border-transparent py-3.5 pr-4 pl-3 text-left text-sm transition-colors -outline-offset-2 hover:bg-canvas aria-pressed:border-teal aria-pressed:bg-teal-wash"
                  >
                    <span className="@max-[22rem]/picker:hidden">
                      <Avatar name={p.full_name} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{p.full_name}</span>
                      <span className="block text-xs text-muted tabular-nums">
                        {p.mrn} · {p.admission_status}
                        {historical(p) && " · Historical"}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">{p.primary_diagnosis ?? "No diagnosis recorded"}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {p.risk_probability !== null && <span className="font-semibold tabular-nums">{percent(p.risk_probability)}</span>}
                      <RiskBadge category={p.risk_category} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Users} title="No matching patients">
              Try another name, ID or diagnosis.
            </EmptyState>
          )
        }
      </Async>
      {data && data.total > 0 && (
        <div className="flex items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted">
          <p role="status" className="tabular-nums">
            {updating ? "Searching…" : `${start + 1}–${start + data.items.length} of ${data.total} patients`}
          </p>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" className="size-9" aria-label="Previous patients" disabled={updating || page <= 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-9"
              aria-label="Next patients"
              disabled={updating || start + PAGE_SIZE >= data.total}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
