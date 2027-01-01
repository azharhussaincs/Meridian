import { type ReactNode, useState } from "react";
import { Legend, TrendChart, type TrendMode } from "@/components/charts";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { Segmented } from "@/components/ui/form";
import { TableFrame } from "@/components/ui/table";
import type { TrendPoint } from "@/types/api";
import { formatDate, percent } from "@/utils/format";

const VIEWS = [
  { value: "patients", label: "Patients" },
  { value: "probability", label: "Mean probability" },
  { value: "table", label: "Table" },
] as const;

function TrendTable({ rows }: { rows: TrendPoint[] }) {
  return (
    <TableFrame label="Assessments per day" className="max-h-80">
      <thead>
        <tr>
          {["Date", "Assessed", "Low", "Moderate", "High", "Mean probability"].map((h, i) => (
            <th key={h} scope="col" className={i ? "num" : undefined}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.toReversed().map((r) => (
          <tr key={r.date}>
            <th scope="row">{formatDate(r.date)}</th>
            <td className="num">{r.assessed}</td>
            <td className="num">{r.low}</td>
            <td className="num">{r.moderate}</td>
            <td className="num">{r.high}</td>
            <td className="num">{percent(r.mean_probability)}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

/** Assessments over time as counts by category, as a mean, or as numbers. */
interface TrendProps {
  rows: TrendPoint[];
  title?: string;
  note: string;
  initial?: TrendMode;
  height?: number;
  action?: ReactNode;
}
export function TrendPanel({ rows, title = "Risk trend", note, initial = "patients", height, action }: TrendProps) {
  const [view, setView] = useState<TrendMode | "table">(initial);
  return (
    <Panel>
      <PanelHeader
        title={title}
        note={note}
        help="Each patient counts once per day, using their last assessment that day. A change can come from which patients were assessed, not only from patients getting better or worse."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label={`${title} view`} value={view} onChange={setView} options={[...VIEWS]} />
            {action}
          </div>
        }
      />
      {view === "table" ? (
        <TrendTable rows={rows} />
      ) : (
        <div className="p-4">
          <div className="mb-2 h-4 text-xs text-muted">{view === "patients" ? <Legend /> : "Mean predicted probability of the patients assessed that day"}</div>
          <TrendChart data={rows} mode={view} height={height} />
        </div>
      )}
    </Panel>
  );
}
