import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/utils/format";
import { Button } from "./button";
import { Select } from "./form";

interface FrameProps {
  label: string;
  /** Turn rows into labelled blocks when the table is narrow. Cells need `data-label`. */
  stack?: boolean;
  /** Keep the first column in view while the rest scrolls sideways. */
  pin?: boolean;
  className?: string;
  children: ReactNode;
}
/** Scrollable table region that keyboard users can reach. */
export function TableFrame({ label, stack, pin, className, children }: FrameProps) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className={cn("@container/table relative overflow-x-auto -outline-offset-2", className)}>
      <table className={cn("data-table", stack && "stack", pin && "pin-first")}>
        <caption className="sr-only">{label}</caption>
        {children}
      </table>
    </div>
  );
}

export type Order = "asc" | "desc";
export function SortHeader({ label, active, order, onSort, className }: { label: string; active: boolean; order: Order; onSort: () => void; className?: string }) {
  const Icon = !active ? ChevronsUpDown : order === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (order === "asc" ? "ascending" : "descending") : undefined} className={className}>
      <button type="button" onClick={onSort} className={cn("-mx-1.5 inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 hover:bg-sunken hover:text-ink", active && "text-ink")}>
        {label}
        <Icon className={cn("size-3.5", !active && "opacity-60")} aria-hidden />
      </button>
    </th>
  );
}

/** Page numbers around the current one, with gaps as null. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return wanted.flatMap((n, i) => (i && n - wanted[i - 1]! > 1 ? [null, n] : [n]));
}

interface PaginationProps {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
  sizes?: number[];
  onSize?: (size: number) => void;
}
export function Pagination({ page, size, total, onPage, sizes, onSize }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-sm text-muted">
      <p role="status" className="tabular-nums">
        {total ? `${(page - 1) * size + 1} to ${Math.min(page * size, total)} of ${total}` : "0 results"}
      </p>
      <div className="flex items-center gap-1">
        {sizes && onSize && (
          <Select aria-label="Rows per page" className="mr-2 h-7 w-auto border-transparent pl-2 text-sm text-muted" value={size} onChange={(e) => onSize(Number(e.target.value))}>
            {sizes.map((n) => (
              <option key={n} value={n}>
                {n} per page
              </option>
            ))}
          </Select>
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        {pageNumbers(page, pages).map((n, i) =>
          n === null ? (
            <span key={`gap-${i}`} className="px-1" aria-hidden>
              …
            </span>
          ) : (
            <Button
              key={n}
              variant="ghost"
              size="icon-sm"
              aria-label={`Page ${n}`}
              aria-current={n === page ? "page" : undefined}
              onClick={() => onPage(n)}
              className="w-auto min-w-7 px-1.5 text-sm tabular-nums aria-[current=page]:bg-sunken aria-[current=page]:text-ink"
            >
              {n}
            </Button>
          ),
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </Button>
      </div>
    </nav>
  );
}
