import type { LucideIcon } from "lucide-react";
import { CircleAlert, Inbox, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { ApiError } from "@/services/api";
import { cn } from "@/utils/format";
import { Button } from "./button";
import { Panel } from "./panel";

export const Skeleton = ({ className }: { className?: string }) => <div className={cn("animate-pulse rounded-sm bg-line/80", className)} aria-hidden />;

export function LoadingRows({ rows = 6, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" className="divide-y">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-6 px-4 py-3">
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3 w-2/5" />
            <Skeleton className="h-2.5 w-1/4" />
          </div>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-24 max-sm:hidden" />
        </div>
      ))}
    </div>
  );
}

/** Holds the shape of a page while its data loads, so nothing jumps when it arrives. */
export function PageSkeleton({ label = "Loading", rail }: { label?: string; rail?: boolean }) {
  return (
    <div role="status" className={cn(rail && "grid gap-5 lg:grid-cols-[var(--spacing-rail)_minmax(0,1fr)]")}>
      <span className="sr-only">{label}</span>
      {rail && (
        <Panel className="h-96 space-y-3 p-4">
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="mt-6 h-16" />
          <Skeleton className="h-16" />
        </Panel>
      )}
      <div className="space-y-5">
        <Panel className="grid grid-cols-2 gap-6 p-5 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2.5">
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-6 w-1/3" />
            </div>
          ))}
        </Panel>
        <Panel>
          <LoadingRows rows={7} label="" />
        </Panel>
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, children, action, className }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-10 text-center", className)}>
      <span className="flex size-12 items-center justify-center rounded-lg bg-teal-wash text-teal"><Icon className="size-6" strokeWidth={1.75} aria-hidden /></span>
      <p className="mt-3 text-lg font-semibold tracking-tight">{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  const id = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-10 text-center">
      <CircleAlert className="size-5 text-high" aria-hidden />
      <p className="mt-2.5 font-medium">{error.message}</p>
      {id && <p className="mt-1 text-xs text-muted">Reference {id}</p>}
      {retry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

interface AsyncProps<T> {
  query: { data: T | undefined; error: Error | null; isPending: boolean; refetch: () => unknown };
  rows?: number;
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
}
/** Renders the loading, error and ready states of a query in one place. */
export function Async<T>({ query, rows, skeleton, children }: AsyncProps<T>) {
  if (query.data !== undefined) return children(query.data);
  if (query.error) return <ErrorState error={query.error} retry={() => query.refetch()} />;
  return skeleton ?? <LoadingRows rows={rows} />;
}

export function Notice({ tone = "info", children, className }: { tone?: "info" | "warning"; children: ReactNode; className?: string }) {
  const Icon = tone === "warning" ? TriangleAlert : Info;
  return (
    <div className={cn("flex gap-2.5 rounded-md px-4 py-3 text-sm", tone === "warning" ? "border border-moderate/30 bg-moderate-wash text-moderate-ink" : "bg-teal-wash text-teal-dark", className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
