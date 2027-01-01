import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import { RangeBar, ReadingChart, Sparkline } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { Segmented } from "@/components/ui/form";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import type { Reading } from "@/types/api";
import { cn, formatRelative, formatShort, formatTime, reading, unitText } from "@/utils/format";
import { flowsheet, groupByCode, rangeFlag } from "@/utils/readings";

const range = (r: Reading) => (r.ref_low !== null && r.ref_high !== null ? `${r.ref_low} to ${r.ref_high}` : "None");

/** Direction is given by an arrow and by words for screen readers, never by colour alone. */
function Flag({ r, words }: { r: Reading; words?: boolean }) {
  const flag = rangeFlag(r);
  if (!flag) return null;
  const Icon = flag === "above" ? ArrowUp : ArrowDown;
  return (
    <span className="inline-flex items-center gap-0.5 align-middle text-xs font-medium text-high-ink">
      <Icon className="size-3" aria-hidden />
      <span className={words ? undefined : "sr-only"}>{flag} range</span>
    </span>
  );
}

export function ReadingList({ rows, label, plain }: { rows: Reading[]; label: string; plain?: boolean }) {
  const [limit, setLimit] = useState(30);
  if (!rows.length) return <EmptyState title="Nothing to show" />;
  return (
    <>
      <TableFrame label={label} stack>
        <thead>
          <tr>
            <th scope="col">Test</th>
            <th scope="col" className="num">
              Result
            </th>
            <th scope="col" className="w-1/5 @max-[40rem]/table:hidden">
              <span className="sr-only">Position against the range</span>
            </th>
            <th scope="col">Reference</th>
            <th scope="col">Time</th>
            {!plain && <th scope="col">Source</th>}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              <td data-label="Result" className={cn("num whitespace-nowrap", rangeFlag(r) && "font-semibold text-high-ink")}>
                <span>
                  {reading(r.value, r.unit)} <Flag r={r} />
                </span>
              </td>
              <td className="@max-[40rem]/table:hidden!">
                <RangeBar r={r} />
              </td>
              <td data-label="Reference" className="whitespace-nowrap text-muted tabular-nums">
                {range(r)}
              </td>
              <td data-label="Time" className="whitespace-nowrap">
                {formatTime(r.observed_at)}
              </td>
              {!plain && (
                <td data-label="Source" className="text-muted">
                  {r.source_document_id ? "Document" : "Record"}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </TableFrame>
      {rows.length > limit && (
        <div className="border-t p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 100)}>
            Show more ({rows.length - limit} left)
          </Button>
        </div>
      )}
    </>
  );
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
/** One row per test and one column per time, newest first, as on a ward chart. */
function Flowsheet({ rows, label }: { rows: Reading[]; label: string }) {
  const [columns, setColumns] = useState(10);
  const sheet = useMemo(() => flowsheet(rows, columns), [rows, columns]);
  return (
    <>
      <TableFrame label={label} pin>
        <thead>
          <tr>
            <th scope="col">Test</th>
            <th scope="col">Reference</th>
            {sheet.times.map((t) => (
              <th key={t} scope="col" className="num">
                {formatShort(t)}
                <span className="block font-normal">{clock.format(new Date(t))}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map(({ first, cells }) => (
            <tr key={first.code}>
              <th scope="row" className="whitespace-nowrap">
                {first.label}
                {first.unit !== "yes/no" && <span className="block text-xs text-muted">{unitText(first.unit)}</span>}
              </th>
              <td className="text-xs whitespace-nowrap text-muted tabular-nums">{range(first)}</td>
              {cells.map((r, i) => (
                <td key={sheet.times[i]} className={cn("num whitespace-nowrap", r && rangeFlag(r) && "bg-high-wash/50 font-semibold text-high-ink")}>
                  {r ? (
                    <>
                      {r.unit === "yes/no" ? reading(r.value, r.unit) : Number(r.value.toFixed(2))} <Flag r={r} />
                    </>
                  ) : (
                    <span className="text-line-strong" aria-label="Not measured">
                      –
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </TableFrame>
      {sheet.total > columns && (
        <div className="border-t p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setColumns(columns + 10)}>
            Show earlier times ({sheet.total - columns} left)
          </Button>
        </div>
      )}
    </>
  );
}

type View = "charts" | "table" | "list";
export function Readings({ rows, label }: { rows: Reading[]; label: string }) {
  const [view, setView] = useState<View>("charts");
  const groups = useMemo(() => groupByCode(rows).filter((g) => g[0]?.unit !== "yes/no"), [rows]);
  if (!rows.length)
    return (
      <Panel>
        <EmptyState title={`No ${label.toLowerCase()} recorded`} />
      </Panel>
    );
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title={label}
        note={view === "charts" ? "Shaded band is the reference range" : view === "table" ? "Newest first" : "Every measurement, with its source"}
        action={
          <Segmented<View>
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "charts", label: "Trends" },
              { value: "table", label: "Table" },
              { value: "list", label: "All results" },
            ]}
          />
        }
      />
      {view === "charts" ? (
        <div className="-mt-px -ml-px grid sm:grid-cols-2 2xl:grid-cols-3">
          {groups.map((g) => (
            <ReadingChart key={g[0]?.code} rows={g} />
          ))}
        </div>
      ) : view === "table" ? (
        <Flowsheet rows={rows} label={label} />
      ) : (
        <ReadingList rows={rows} label={label} />
      )}
    </Panel>
  );
}

/** Newest value of each vital sign, with its recent course. */
export function VitalTiles({ rows }: { rows: Reading[] }) {
  const groups = groupByCode(rows).filter((g) => g[0]?.unit !== "yes/no");
  const newest = groups[0]?.[0];
  const flags = rows.filter((r) => r.unit === "yes/no" && r.observed_at === newest?.observed_at && r.value);
  return (
    <Panel className="overflow-hidden">
      <PanelHeader title="Latest vital signs" note={newest ? `Recorded ${formatRelative(newest.observed_at)}${flags.length ? `. ${flags.map((f) => f.label).join(", ")}: yes` : ""}` : undefined} />
      {groups.length ? (
        <dl className="-mt-px -ml-px grid grid-cols-2 md:grid-cols-3">
          {groups.map((g) => {
            const r = g[0]!;
            const value = Number(r.value.toFixed(1));
            return (
              <div key={r.code} className="border-t border-l px-4 py-3">
                <dt className="text-sm text-muted">{r.label}</dt>
                <dd className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className={cn("text-xl font-semibold tracking-tight", rangeFlag(r) && "text-high-ink")}>{value}</span>
                  <span className="text-xs text-muted">{unitText(r.unit)}</span>
                  <Flag r={r} words />
                </dd>
                <dd className="mt-1.5">
                  <Sparkline rows={g} label={`${r.label}, last ${Math.min(g.length, 12)} readings`} />
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <EmptyState title="No vital signs recorded" />
      )}
    </Panel>
  );
}
