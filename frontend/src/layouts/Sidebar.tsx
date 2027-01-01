import { PanelLeftClose, PanelLeftOpen, ShieldCheck, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { Link, NavLink } from "react-router";
import { Tooltip } from "@/components/ui/overlay";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/utils/format";
import { allowedNav, type NavItem } from "./nav";

function Item({ item: { to, label, icon: Icon }, mini }: { item: NavItem; mini?: boolean }) {
  const link = (
    <NavLink
      to={to}
      end={to === "/"}
      className={({ isActive }) =>
        cn(
          "flex min-h-11 items-center gap-3 rounded-md px-3.5 py-2 text-sm font-medium transition-colors -outline-offset-2",
          mini && "justify-center px-0",
          isActive
            ? "bg-teal-wash font-semibold text-teal-dark shadow-[inset_3px_0_var(--color-teal)]"
            : "text-[#43566c] hover:bg-sunken hover:text-ink",
        )
      }
    >
      <Icon className="size-[1.2rem] shrink-0" strokeWidth={1.8} aria-hidden />
      <span className={mini ? "sr-only" : undefined}>{label}</span>
    </NavLink>
  );
  return mini ? <Tooltip label={label}>{link}</Tooltip> : link;
}

function Brand({ mini }: { mini?: boolean }) {
  return (
    <Link to="/" className={cn("flex h-topbar shrink-0 items-center gap-3 px-6 -outline-offset-4", mini && "justify-center px-0")} aria-label="Meridian Clinical Risk, home">
      <img src="/icon.svg" alt="" className="size-10" />
      {!mini && (
        <span>
          <span className="block text-[1.35rem] leading-6 font-bold tracking-tighter">Meridian</span>
          <span className="block text-xs font-medium tracking-wide text-muted">Clinical Risk</span>
        </span>
      )}
    </Link>
  );
}

function Contents({ mini }: { mini?: boolean }) {
  const { can } = useAuth();
  return (
    <>
      <nav aria-label="Main" className="flex-1 overflow-x-hidden overflow-y-auto px-4 py-6 [scrollbar-width:thin] [@media(height<54rem)]:py-3">
        {allowedNav(can).map((g, i) => (
          <div key={g.group} className={cn(i > 0 && "mt-8 [@media(height<54rem)]:mt-4", mini && i > 0 && "mt-3 border-t pt-3")}>
            {!mini && <p className="mb-2.5 px-3.5 text-2xs font-semibold tracking-[.105em] text-muted uppercase">{g.group}</p>}
            <ul className="space-y-1">
              {g.items.map((n) => (
                <li key={n.to}><Item item={n} mini={mini} /></li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      {!mini && (
        <div className="mx-4 mb-5 rounded-lg bg-teal-wash/55 p-4 text-xs leading-relaxed text-muted [@media(height<50rem)]:hidden">
          <p className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-teal-dark">
            <ShieldCheck className="size-4.5" aria-hidden /> Research use only
          </p>
          Synthetic patients only. A qualified clinician must review every output.
        </div>
      )}
    </>
  );
}

export function Sidebar({ mini, onToggle }: { mini: boolean; onToggle: () => void }) {
  const Icon = mini ? PanelLeftOpen : PanelLeftClose;
  const label = mini ? "Expand menu" : "Collapse menu";
  return (
    <aside className="sticky top-0 flex h-dvh flex-col border-r bg-surface max-lg:hidden">
      <Brand mini={mini} />
      <Contents mini={mini} />
      <div className="flex justify-center border-t p-3">
        <button type="button" onClick={onToggle} aria-label={label} aria-expanded={!mini}
          className={cn("flex min-h-10 items-center gap-3 rounded-md px-4 text-sm font-medium text-muted transition-colors hover:bg-sunken hover:text-ink", !mini && "w-full")}>
          <Icon className="size-4.5" aria-hidden />
          {!mini && label}
        </button>
      </div>
    </aside>
  );
}

export function MobileMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 animate-fade bg-midnight/50 lg:hidden" />
        <Dialog.Content aria-describedby={undefined} onClick={(e) => { if ((e.target as Element).closest("a")) onOpenChange(false); }}
          className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[90vw] animate-drawer flex-col bg-surface shadow-modal lg:hidden">
          <Dialog.Title className="sr-only">Menu</Dialog.Title>
          <Brand />
          <Contents />
          <Dialog.Close aria-label="Close menu" className="absolute top-3 right-3 rounded-md p-2 text-muted hover:bg-sunken">
            <X className="size-5" />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
