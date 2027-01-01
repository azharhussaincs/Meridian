import { CircleCheck, CircleX } from "lucide-react";

export const Outcome = ({ good, children }: { good: boolean; children: string }) => {
  const Icon = good ? CircleCheck : CircleX;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${good ? "bg-low-wash text-low-ink" : "bg-high-wash text-high-ink"}`}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {children}
    </span>
  );
};
