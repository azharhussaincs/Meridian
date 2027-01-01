import { Tabs as RadixTabs } from "radix-ui";
import { type ReactNode, useEffect, useRef } from "react";

interface Tab {
  id: string;
  label: string;
  count?: number;
  content: ReactNode;
}
export function Tabs({ label, value, onChange, tabs }: { label: string; value: string; onChange: (value: string) => void; tabs: Tab[] }) {
  const list = useRef<HTMLDivElement>(null);
  // Keeps the chosen tab in view when the row of tabs is wider than the screen.
  useEffect(() => {
    const row = list.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row && tab) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.clientWidth) / 2;
  }, [value]);
  return (
    <RadixTabs.Root value={value} onValueChange={onChange}>
      <RadixTabs.List ref={list} aria-label={label} className="relative flex gap-6 overflow-x-auto border-b [scrollbar-width:thin]">
        {tabs.map((t) => (
          <RadixTabs.Trigger
            key={t.id}
            value={t.id}
            className="relative flex-none py-3 text-sm font-semibold whitespace-nowrap text-muted transition-colors -outline-offset-2 after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-transparent hover:text-ink data-[state=active]:text-teal-dark data-[state=active]:after:border-teal"
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 rounded-sm bg-sunken px-1.5 py-px text-2xs text-muted tabular-nums">{t.count}</span>}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {tabs.map((t) => (
        <RadixTabs.Content key={t.id} value={t.id} className="pt-5">
          {t.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
