import { CircleCheck, CircleDashed, CircleDot, CircleHelp, CircleX, Clock, OctagonAlert, TriangleAlert } from "lucide-react";
import type { AdmissionStatus, ReviewPriority, ReviewStatus, RiskCategory, Thresholds } from "@/types/api";
import { cn, percent, sentence } from "@/utils/format";

const styles = {
  low: { icon: CircleCheck, chip: "bg-low-wash text-low-ink", fill: "bg-low", label: "Low" },
  moderate: { icon: TriangleAlert, chip: "bg-moderate-wash text-moderate-ink", fill: "bg-moderate", label: "Moderate" },
  high: { icon: OctagonAlert, chip: "bg-high-wash text-high-ink", fill: "bg-high", label: "High" },
} as const;

const avatarColors = [
  "bg-teal-wash text-teal-dark", "bg-[#e6efff] text-[#315baa]",
  "bg-[#eee9ff] text-[#6443a7]", "bg-[#e5f1f8] text-[#25587c]",
  "bg-[#f7e9f3] text-[#924270]", "bg-[#e8edf4] text-[#3b5369]",
];

const initials = (name: string) => {
  const parts = name.replace(/^Dr /, "").split(" ");
  return `${parts[0]?.[0] ?? ""}${parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : ""}`.toUpperCase();
};
/** Initials beside a name. Decorative: the name is always written next to it. */
export const Avatar = ({ name, size = "md", tone = "light" }: { name: string; size?: "md" | "lg"; tone?: "light" | "dark" }) => (
  <span
    aria-hidden
    className={cn(
      "inline-flex shrink-0 items-center justify-center rounded-full font-semibold",
      size === "lg" ? "size-13 text-lg" : "size-9 text-xs",
      tone === "dark" ? "bg-navy text-white" : avatarColors[Array.from(name).reduce((n, c) => n + c.charCodeAt(0), 0) % avatarColors.length],
    )}
  >
    {initials(name)}
  </span>
);

/** Colour, icon and word together, so the category never depends on colour alone. */
export function RiskBadge({ category, className }: { category: RiskCategory | null; className?: string }) {
  if (!category)
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-sm text-muted", className)}>
        <CircleDashed className="size-3.5" aria-hidden />
        Not assessed
      </span>
    );
  const { icon: Icon, chip, label } = styles[category];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 align-middle text-xs font-semibold whitespace-nowrap", chip, className)}>
      <Icon className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}

/** Category, probability and a 0 to 100% bar in one table cell. */
export function RiskCell({ category, probability, bar = true }: { category: RiskCategory | null; probability: number | null; bar?: boolean }) {
  if (!category || probability === null) return <RiskBadge category={null} />;
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="min-w-25">
        <RiskBadge category={category} />
      </span>
      <span className="w-14 text-right font-medium tabular-nums">{percent(probability)}</span>
      {bar && (
        <span className="h-1.5 w-12 overflow-hidden rounded-full bg-sunken max-sm:hidden" aria-hidden>
          <span className={cn("block h-full rounded-full", styles[category].fill)} style={{ width: `${Math.max(probability * 100, 3)}%` }} />
        </span>
      )}
    </span>
  );
}

const priorities: Record<ReviewPriority, { text: string; className: string }> = {
  urgent: { text: "Higher priority", className: "font-semibold text-high-ink" },
  soon: { text: "Elevated priority", className: "font-medium text-moderate-ink" },
  routine: { text: "Routine", className: "text-muted" },
};
export const PriorityLabel = ({ priority, compact }: { priority: ReviewPriority; compact?: boolean }) => (
  <span className={cn("inline-flex items-center gap-1.5 text-sm", priorities[priority].className)}>
    {priority !== "routine" && <Clock className="size-3.5" aria-hidden />}
    {compact ? priorities[priority].text.split(" ")[0] : priorities[priority].text}
  </span>
);

export const reviewText: Record<ReviewStatus, string> = {
  pending: "Awaiting review",
  agreed: "Clinician agreed",
  disagreed: "Clinician disagreed",
  needs_information: "More information needed",
};
const reviewIcon = { pending: CircleDot, agreed: CircleCheck, disagreed: CircleX, needs_information: CircleHelp } as const;
export function ReviewLabel({ status }: { status: ReviewStatus }) {
  const Icon = reviewIcon[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs", status === "pending" && "text-muted")}>
      <Icon className={cn("size-3.5 shrink-0", status === "agreed" ? "text-low" : status === "disagreed" ? "text-high" : status === "needs_information" ? "text-moderate" : "text-line-strong")} aria-hidden />
      {reviewText[status]}
    </span>
  );
}

/** Filled while in hospital, hollow otherwise. */
export const AdmissionLabel = ({ status }: { status: AdmissionStatus }) => (
  <span className="inline-flex items-center gap-2">
    <span className={cn("size-2 rounded-full border", status === "inpatient" ? "border-teal bg-teal" : "border-line-strong")} aria-hidden />
    {sentence(status)}
  </span>
);

interface ScaleProps {
  probability: number;
  low: number;
  high: number;
  thresholds: Pick<Thresholds, "moderate" | "high">;
}
/** Square-root scale: most probabilities are small, and a linear axis would squash the thresholds together. */
export const scalePosition = (p: number) => Math.sqrt(Math.min(Math.max(p, 0), 1)) * 100;

/** Probability, model range and category boundaries on one line. */
export function RiskScale({ probability, low, high, thresholds }: ScaleProps) {
  const m = scalePosition(thresholds.moderate);
  const h = scalePosition(thresholds.high);
  const bands = [
    { name: "Low", from: 0, to: m, className: "bg-low/30" },
    { name: "Moderate", from: m, to: h, className: "bg-moderate/35" },
    { name: "High", from: h, to: 100, className: "bg-high/30" },
  ];
  const ticks = [
    { at: m, text: percent(thresholds.moderate) },
    { at: h, text: percent(thresholds.high) },
  ];
  return (
    <div
      role="img"
      aria-label={`Predicted probability ${percent(probability)}, range ${percent(low)} to ${percent(high)}. Moderate starts at ${percent(thresholds.moderate)}, high at ${percent(thresholds.high)}.`}
    >
      <div className="relative h-5 text-xs text-muted">
        {bands.map((b) => (
          <span key={b.name} className="absolute -translate-x-1/2" style={{ left: `${(b.from + b.to) / 2}%` }}>
            {b.name}
          </span>
        ))}
      </div>
      <div className="relative h-8">
        {bands.map((b) => (
          <span key={b.name} className={cn("absolute top-2.5 h-3 rounded-[2px]", b.className)} style={{ left: `${b.from}%`, width: `calc(${b.to - b.from}% - 2px)` }} />
        ))}
        <span
          className="absolute top-2 h-4 rounded-sm border border-navy bg-navy/20"
          style={{ left: `${scalePosition(low)}%`, width: `${Math.max(scalePosition(high) - scalePosition(low), 0.6)}%` }}
        />
        <span className="absolute top-0 h-8 w-1 -translate-x-1/2 rounded-full bg-navy ring-2 ring-surface" style={{ left: `${scalePosition(probability)}%` }} />
      </div>
      <div className="relative h-4 text-xs text-muted tabular-nums">
        <span className="absolute left-0">0%</span>
        {ticks.map((t) => (
          <span key={t.text} className="absolute -translate-x-1/2" style={{ left: `${t.at}%` }}>
            {t.text}
          </span>
        ))}
        <span className="absolute right-0">100%</span>
      </div>
    </div>
  );
}
