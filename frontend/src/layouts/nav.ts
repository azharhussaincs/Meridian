import type { LucideIcon } from "lucide-react";
import { ChartColumn, ClipboardList, Cpu, HeartPulse, LayoutDashboard, Sparkles, Settings2, UserCog, Users } from "lucide-react";
import type { Permission } from "@/types/api";

export interface NavItem {
  to: string;
  label: string;
  /** What the page is for, shown in search. */
  about: string;
  icon: LucideIcon;
  needs?: Permission;
}
export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Clinical workspace",
    items: [
      { to: "/", label: "Clinical Dashboard", about: "Who needs review now", icon: LayoutDashboard },
      { to: "/patients", label: "Patient Registry", about: "Find and open a patient record", icon: Users, needs: "patients:read" },
      { to: "/assess", label: "Risk Assessment", about: "Estimate ICU transfer risk within 48 hours", icon: HeartPulse, needs: "assessments:run" },
      { to: "/copilot", label: "Clinical AI Copilot", about: "Ask questions about one patient's record", icon: Sparkles, needs: "ai:use" },
    ],
  },
  {
    group: "Intelligence",
    items: [
      { to: "/analytics", label: "Clinical Analytics", about: "Risk and review across the population", icon: ChartColumn, needs: "analytics:read" },
      { to: "/models", label: "Model Intelligence", about: "How the risk model was built and how well it performs", icon: Cpu, needs: "models:read" },
    ],
  },
  {
    group: "System",
    items: [
      { to: "/users", label: "User Management", about: "Accounts, roles and access", icon: UserCog, needs: "users:manage" },
      { to: "/audit", label: "Audit Logs", about: "Who did what, and when", icon: ClipboardList, needs: "audit:read" },
      { to: "/settings", label: "System Settings", about: "Services, security and AI configuration", icon: Settings2, needs: "users:manage" },
    ],
  },
];
export const allowedNav = (can: (p: Permission) => boolean) =>
  NAV.map((g) => ({ ...g, items: g.items.filter((i) => !i.needs || can(i.needs)) })).filter((g) => g.items.length);
