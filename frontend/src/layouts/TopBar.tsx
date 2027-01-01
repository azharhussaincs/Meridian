import { inWindow, predictionWindow } from "@/utils/window";
import { Bell, CalendarDays, ChevronDown, FlaskConical, KeyRound, LogOut, Menu as MenuIcon, Settings2 } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { Avatar, RiskBadge, ReviewLabel } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadingRows } from "@/components/ui/feedback";
import { floating, Menu, type MenuItem } from "@/components/ui/overlay";
import { useAuth } from "@/hooks/useAuth";
import { useAcknowledgeAlert, useAlerts } from "@/hooks/useData";
import type { Alert } from "@/types/api";
import { cn, formatLong, formatRelative, percent, sentence } from "@/utils/format";
import { CommandPalette } from "./CommandPalette";
import { PasswordDialog } from "./PasswordDialog";

/** One alert with its acknowledge action. Used by the notification centre and the dashboard. */

export function AlertRow({ alert: a, onOpen, compact }: { alert: Alert; onOpen?: () => void; compact?: boolean }) {
  const acknowledge = useAcknowledgeAlert();
  return (
    <li className="px-5 py-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0">
          <Link
            to={a.assessment_id ? `/assessments/${a.assessment_id}` : `/patients/${a.patient_id}`}
            onClick={onOpen}
            className="font-semibold hover:text-teal-dark hover:underline"
          >
            {a.patient_name}
          </Link>{" "}
          <span className="text-xs text-muted tabular-nums">{a.mrn}</span>
        </p>
        <RiskBadge category={a.category} />
      </div>
      {!compact && a.assessment_id && a.probability != null && <p className="mt-1 text-sm text-muted">{a.message.replace(`${a.mrn}: a`, "A")}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
        {a.assessment_id && a.probability != null ? (
          <span>
            <strong className="font-semibold text-ink tabular-nums">{percent(a.probability)}</strong> ICU transfer risk
          </span>
        ) : (
          <span>{a.message}</span>
        )}
        {a.index_time && <span title={predictionWindow(a.index_time)}>{inWindow(a.index_time, a.open_encounter) ? "Within window" : "Historical"}</span>}
        <time dateTime={a.created_at}>· {formatRelative(a.created_at)}</time>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {a.review_status && <ReviewLabel status={a.review_status} />}
        <Button
          variant="secondary"
          size="sm"
          loading={acknowledge.isPending}
          onClick={() => acknowledge.mutate(a.id)}
          aria-label={`Acknowledge alert for ${a.patient_name}`}
        >
          Acknowledge
        </Button>
      </div>
    </li>
  );
}

function Notifications() {
  const { data, isPending } = useAlerts(true);
  const [open, setOpen] = useState(false);
  const count = data?.length ?? 0;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon" className="relative [&_svg]:size-5" aria-label={count ? `Notifications, ${count} open` : "Notifications"}>
          <Bell />
          {count > 0 && (
            <span className="absolute top-0 right-0 min-w-4 rounded-full bg-high-ink px-1 text-2xs font-semibold text-white ring-2 ring-surface">
              {count > 29 ? "30+" : count}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label="Notifications" className={cn(floating, "w-[min(26rem,calc(100vw-1rem))]")}>
          <p className="flex items-baseline justify-between border-b px-4 py-3 font-semibold">
            Open alerts
            {count > 0 && <span className="text-xs font-normal text-muted">{count > 29 ? "Latest 30" : `${count} waiting`}</span>}
          </p>
          <div className="max-h-[min(28rem,70dvh)] overflow-y-auto">
            {isPending ? (
              <LoadingRows rows={3} />
            ) : !count ? (
              <EmptyState icon={Bell} title="No open alerts">
                Alerts appear here when an assessment needs attention.
              </EmptyState>
            ) : (
              <ul className="divide-y">
                {data?.map((a) => (
                  <AlertRow key={a.id} alert={a} onOpen={() => setOpen(false)} />
                ))}
              </ul>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function UserMenu() {
  const { user, logout, can } = useAuth();
  const navigate = useNavigate();
  const [changing, setChanging] = useState(false);
  if (!user) return null;
  const items: MenuItem[] = [{ label: "Change password", icon: KeyRound, onSelect: () => setChanging(true) }];
  if (can("users:manage")) items.push({ label: "System settings", icon: Settings2, onSelect: () => navigate("/settings") });
  items.push({ label: "Sign out", icon: LogOut, onSelect: () => void logout() });
  return (
    <>
      <Menu
        trigger={
          <button
            type="button"
            className="flex items-center gap-2.5 rounded-md p-1 text-left transition-colors hover:bg-sunken"
            aria-label={`Account menu for ${user.full_name}`}
          >
            <Avatar name={user.full_name} tone="dark" />
            <span className="max-w-44 leading-tight max-lg:hidden">
              <span className="block truncate text-sm font-semibold">{user.full_name}</span>
              <span className="block text-xs text-muted">{sentence(user.role)}</span>
            </span>
            <ChevronDown className="size-4 text-muted max-lg:hidden" aria-hidden />
          </button>
        }
        header={
          <>
            <p className="font-medium">{user.full_name}</p>
            <p className="text-muted">
              {user.username ? `${user.username}, ` : ""}
              {user.email}
            </p>
            <p className="mt-1 text-xs text-muted">{user.title ?? sentence(user.role)}</p>
          </>
        }
        items={items}
      />
      <PasswordDialog open={changing} onOpenChange={setChanging} />
    </>
  );
}

export function TopBar({ onMenu, trailRef }: { onMenu: () => void; trailRef: (el: HTMLElement | null) => void }) {
  const { can } = useAuth();
  return (
    <header className="page-gutters sticky top-0 z-20 flex h-topbar items-center gap-1 border-b bg-surface sm:gap-3">
      <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={onMenu}>
        <MenuIcon />
      </Button>
      <div ref={trailRef} className="peer min-w-0 empty:hidden md:max-w-[45%]" />
      <CommandPalette />
      <div className="ml-auto flex shrink-0 items-center gap-5 peer-[:not(:empty)]:[&>span:first-child]:hidden">
        <span className="flex items-center gap-2 text-sm text-muted max-[90rem]:hidden">
          <CalendarDays className="size-4" aria-hidden />
          {formatLong(new Date().toISOString())}
        </span>
        <span className="flex items-center gap-1.5 rounded-full bg-teal-wash/75 px-2.5 py-1.5 text-xs font-medium text-teal-dark max-[24rem]:px-1">
          <FlaskConical className="size-3.5 max-[24rem]:hidden" aria-hidden />
          Synthetic data
        </span>
      </div>
      {can("patients:read") && <Notifications />}
      <div className="border-l pl-1 sm:pl-4">
        <UserMenu />
      </div>
    </header>
  );
}
