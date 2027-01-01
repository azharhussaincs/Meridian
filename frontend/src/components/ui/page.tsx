import { ChevronRight } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { cn } from "@/utils/format";

export interface Crumb {
  label: string;
  to?: string;
}
/** The place in the top bar where the current page puts its breadcrumb. */
export const TrailSlot = createContext<HTMLElement | null>(null);

/** Sets the browser title and the breadcrumb. The last item is the current page. */
export function Trail({ items }: { items: Crumb[] }) {
  const slot = useContext(TrailSlot);
  const title = items.at(-1)?.label;
  useEffect(() => {
    document.title = `${title} | Meridian Clinical Risk`;
  }, [title]);
  if (!slot || items.length < 2) return null;
  return createPortal(
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={c.label} className={cn("flex min-w-0 items-center gap-1", !last && "max-sm:hidden")}>
              {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-line-strong max-sm:hidden" aria-hidden />}
              {c.to ? (
                <Link to={c.to} className="truncate rounded-sm px-1 text-muted hover:text-ink hover:underline">
                  {c.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={cn("truncate px-1", last ? "font-medium" : "text-muted")}>
                  {c.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>,
    slot,
  );
}

/** The strip at the top of every page: what the page is, what it is for, and its main actions. */
export function PageHeader({ title, note, actions, trail }: { title: string; note?: ReactNode; actions?: ReactNode; trail?: Crumb[] }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
      <Trail items={trail ?? [{ label: title }]} />
      <div className="min-w-0 flex-[1_1_30rem]">
        <h1 className="page-title">{title}</h1>
        {note && <p className="mt-1.5 max-w-[90ch] text-sm text-muted">{note}</p>}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
