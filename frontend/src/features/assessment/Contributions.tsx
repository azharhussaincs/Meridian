import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Contribution } from "@/types/api";
import { reading } from "@/utils/format";

const SHORT = 8;
const row = "grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-center gap-x-4 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1.5fr)_3rem]";

/** SHAP values: factors pushing the estimate up or down, on a shared zero line. */
export function Contributions({ items }: { items: Contribution[] }) {
  const [all, setAll] = useState(false);
  const observed = items.filter((c) => c.observed);
  const shown = all ? observed : observed.slice(0, SHORT);
  const max = Math.max(...observed.map((c) => Math.abs(c.contribution)), 0.01);
  return (
    <div>
      <div className={`${row} border-b pb-2 text-xs text-muted`} aria-hidden>
        <span>Factor</span>
        <span className="text-right max-sm:hidden">Recorded value</span>
        <span className="grid grid-cols-2">
          <span className="pr-2 text-right">Lowers</span>
          <span className="pl-2">Raises</span>
        </span>
        <span className="text-right max-sm:hidden">Effect</span>
      </div>
      <ul className="divide-y divide-line/60">
        {shown.map((c) => {
          const up = c.contribution > 0;
          const width = `${(Math.abs(c.contribution) / max) * 100}%`;
          const value = c.value === null ? "" : reading(c.value, c.unit ?? "");
          return (
            <li key={c.feature} className={`${row} min-h-8 py-1 text-sm`}>
              <span className="min-w-0">
                {c.label} <span className="text-muted tabular-nums sm:hidden">{value}</span>
              </span>
              <span className="text-right text-muted tabular-nums max-sm:hidden">{value}</span>
              <span className="grid h-3.5 grid-cols-2">
                <span className="flex justify-end border-r border-line-strong pr-px">{!up && <span className="h-full rounded-l-[3px] bg-cyan" style={{ width }} />}</span>
                <span className="pl-px">{up && <span className="block h-full rounded-r-[3px] bg-navy" style={{ width }} />}</span>
                <span className="sr-only">{up ? "raises" : "lowers"} the estimate</span>
              </span>
              <span className="text-right text-xs text-muted tabular-nums max-sm:hidden">
                {up ? "+" : "−"}
                {Math.abs(c.contribution).toFixed(2)}
              </span>
            </li>
          );
        })}
      </ul>
      {observed.length > SHORT && (
        <Button variant="ghost" size="sm" className="mt-2 -ml-2.5" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${observed.length}`}
        </Button>
      )}
    </div>
  );
}
