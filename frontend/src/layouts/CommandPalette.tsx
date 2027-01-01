import { CornerDownLeft, Search } from "lucide-react";
import { Dialog } from "radix-ui";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { Avatar, RiskBadge } from "@/components/risk";
import { useAuth } from "@/hooks/useAuth";
import { usePatients } from "@/hooks/useData";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/utils/format";
import { allowedNav } from "./nav";

interface Option {
  id: string;
  to: string;
  group: string;
  content: ReactNode;
}

function Palette({ close }: { close: () => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const listId = useId();
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const typed = text.trim();
  const q = useDebouncedValue(typed, 180);
  const searching = can("patients:read") && q.length > 1;
  const patients = usePatients({ q, size: 6, sort: "name", order: "asc" }, searching);

  const pages: Option[] = allowedNav(can)
    .flatMap((g) => g.items)
    .filter((n) => `${n.label} ${n.about}`.toLowerCase().includes(typed.toLowerCase()))
    .map(({ to, label, about, icon: Icon }) => ({
      id: to,
      to,
      group: "Pages",
      content: (
        <span className="flex items-center gap-3">
          <Icon className="size-4 text-muted" aria-hidden />
          {label}
          <span className="truncate text-sm text-muted max-sm:hidden">{about}</span>
        </span>
      ),
    }));
  const found: Option[] = (searching ? (patients.data?.items ?? []) : []).map((p) => ({
    id: p.id,
    to: `/patients/${p.id}`,
    group: "Patients",
    content: (
      <span className="flex items-center gap-3">
        <Avatar name={p.full_name} />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{p.full_name}</span> <span className="text-muted tabular-nums">{p.mrn}</span>
          <span className="block truncate text-sm text-muted">{p.primary_diagnosis ?? "No diagnosis recorded"}</span>
        </span>
        <RiskBadge category={p.risk_category} />
      </span>
    ),
  }));
  const options = [...found, ...pages];
  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, listId]);
  const go = (o: Option) => {
    close();
    navigate(o.to);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((i) => Math.max(0, Math.min(i + 1, options.length - 1)));
    else if (e.key === "ArrowUp") setActive((i) => Math.max(i - 1, 0));
    else if (e.key === "Enter" && !e.nativeEvent.isComposing && options[active]) go(options[active]);
    else return;
    e.preventDefault();
  };
  const waiting = can("patients:read") && typed.length > 1 && (typed !== q || patients.isFetching);
  return (
    <>
      <div className="flex items-center gap-3 border-b px-4">
        <Search className="size-4 shrink-0 text-muted" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-label={can("patients:read") ? "Search patients and pages" : "Search pages"}
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-activedescendant={options[active] && `${listId}-${active}`}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={can("patients:read") ? "Patient name, number or diagnosis, or a page" : "Go to a page"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-12 min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted sm:text-base"
        />
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="max-h-[60dvh] overflow-y-auto p-1.5">
        {options.map((o, i) => (
          <li key={o.id} role="presentation">
            {o.group !== options[i - 1]?.group && <p className="px-2.5 pt-2 pb-1 text-xs text-muted">{o.group}</p>}
            <div
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onClick={() => go(o)}
              onMouseMove={() => setActive(i)}
              className={cn("cursor-pointer rounded-md px-2.5 py-2", i === active && "bg-teal-wash")}
            >
              {o.content}
            </div>
          </li>
        ))}
        {!options.length && (
          <li role="presentation" className="px-3 py-6 text-center text-sm text-muted">
            {waiting ? "Searching" : "Nothing matches"}
          </li>
        )}
      </ul>
      <p className="flex items-center gap-1.5 border-t px-4 py-2 text-xs text-muted max-sm:hidden" aria-hidden>
        <CornerDownLeft className="size-3.5" /> to open, arrow keys to move, Esc to close
      </p>
      <p role="status" className="sr-only">
        {waiting ? "Searching" : `${options.length} results`}
      </p>
    </>
  );
}

export function CommandPalette() {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const toggle = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, []);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        aria-label="Search"
        className="flex h-control items-center gap-2 rounded-md text-sm text-muted transition-colors hover:text-ink max-md:size-control max-md:justify-center max-md:hover:bg-sunken md:w-[min(38vw,28rem)] md:border md:bg-canvas md:px-3 md:hover:border-line-strong"
      >
        <Search className="size-4.5" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left max-md:hidden">{can("patients:read") ? "Search patients or pages" : "Search pages"}</span>
        <kbd className="rounded-sm border bg-surface px-1.5 py-0.5 font-sans text-2xs max-lg:hidden">Ctrl K</kbd>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 animate-fade bg-midnight/50" />
        <Dialog.Content aria-describedby={undefined} className="fixed inset-x-3 top-[10dvh] z-50 mx-auto max-w-xl animate-rise overflow-hidden rounded-lg border bg-surface shadow-modal">
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <Palette close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
