import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/utils/format";
import { Explain } from "./overlay";

/** A shared surface for related controls and data. */
export function Panel({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("panel-surface overflow-clip", className)} {...props} />;
}

export function PanelHeader({ title, note, help, action }: { title: ReactNode; note?: ReactNode; help?: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-15 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-4 sm:px-5">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          {title}
          {help && <Explain label={typeof title === "string" ? title : "this section"}>{help}</Explain>}
        </h2>
        {note && <p className="mt-0.5 text-sm text-muted">{note}</p>}
      </div>
      {action}
    </div>
  );
}

/** A row of headline figures separated by rules, not a set of separate cards. */
export function StatStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <Panel className={cn("overflow-hidden", className)}>
      <dl className="-mt-px -ml-px grid grid-cols-2 *:border-t *:border-l max-lg:[&>:last-child:nth-child(odd)]:col-span-2 lg:grid-flow-col lg:grid-cols-none lg:auto-cols-fr">{children}</dl>
    </Panel>
  );
}

export function Stat({ label, value, note, help, tone, className }: { label: string; value: ReactNode; note?: ReactNode; help?: string; tone?: "high"; className?: string }) {
  return (
    <div className={cn("relative px-4 py-5 sm:px-5", className)}>
      <dt className="flex items-center gap-1.5 text-sm text-muted">
        {label}
        {help && <Explain label={label}>{help}</Explain>}
      </dt>
      <dd className={cn("my-1.5 text-2xl font-semibold tracking-tighter tabular-nums", tone === "high" && "text-high-ink")}>{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-muted">{note}</dd>}
    </div>
  );
}

/** Label and value pairs in two aligned columns. */
export function Facts({ items, className }: { items: [string, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[fit-content(55%)_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm", className)}>
      {items.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="text-right break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
