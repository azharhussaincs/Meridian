import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router";
import { TrailSlot } from "@/components/ui/page";
import { cn } from "@/utils/format";
import { MobileMenu, Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

const KEY = "sidebar-collapsed";

export function AppLayout() {
  const [mini, setMini] = useState(() => localStorage.getItem(KEY) === "1");
  const [menu, setMenu] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [pathname]);
  const toggle = () => {
    localStorage.setItem(KEY, mini ? "0" : "1");
    setMini(!mini);
  };
  return (
    <div className={cn("min-h-dvh lg:grid", mini ? "lg:grid-cols-[var(--spacing-sidebar-min)_minmax(0,1fr)]" : "lg:grid-cols-[var(--spacing-sidebar)_minmax(0,1fr)]")}>
      <a href="#main" className="sr-only z-50 rounded-md bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to content
      </a>
      <Sidebar mini={mini} onToggle={toggle} />
      <MobileMenu open={menu} onOpenChange={setMenu} />
      <TrailSlot value={slot}>
        <div className="min-w-0">
          <TopBar onMenu={() => setMenu(true)} trailRef={setSlot} />
          <main id="main" tabIndex={-1} className="page-gutters mx-auto max-w-page pt-5 pb-10 outline-none md:pt-7">
            <Outlet />
          </main>
        </div>
      </TrailSlot>
    </div>
  );
}
