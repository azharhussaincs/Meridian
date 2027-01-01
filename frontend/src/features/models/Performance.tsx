import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { axis, COLORS, Figure, IntervalMark, Tip, tip } from "@/components/charts";
import { Panel, PanelHeader, Stat, StatStrip } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import type { ModelMetrics } from "@/types/api";
import { cn, percent, sentence } from "@/utils/format";

export const two = (n: number | null) => (n === null ? "None" : n.toFixed(2));
export const three = (n: number) => n.toFixed(3);

interface CurveProps {
  title: string;
  note: string;
  data: object[];
  x: string;
  y: string;
  xKey?: string;
  yKey?: string;
  /** Draws the reference line: a diagonal, or a level such as the rate expected by chance. */
  reference: "diagonal" | number;
  points?: boolean;
  /** How to read the chart, in words. */
  read: string;
}
function Curve({ title, note, read, data, x, y, xKey = "x", yKey = "y", reference, points }: CurveProps) {
  const name = { fill: COLORS.muted, fontSize: 11 };
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const line = { stroke: COLORS.muted, strokeDasharray: "4 4" };
  return (
    <Panel>
      <PanelHeader title={title} note={note} />
      <div className="p-3">
        <Figure label={`${title}: ${note}`} height={250}>
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 18, left: 0 }}>
            <CartesianGrid stroke={COLORS.grid} />
            <XAxis dataKey={xKey} type="number" domain={[0, 1]} ticks={ticks} {...axis} label={{ value: x, position: "insideBottom", offset: -10, ...name }} />
            <YAxis type="number" domain={[0, 1]} ticks={ticks} {...axis} width={48} label={{ value: y, angle: -90, position: "insideLeft", offset: 6, style: { textAnchor: "middle" }, ...name }} />
            {reference === "diagonal" ? <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 1, y: 1 }]} {...line} /> : <ReferenceLine y={reference} {...line} />}
            <Tooltip
              content={tip<Record<string, number>>((r) => (
                <Tip title={`${x} ${two(r[xKey] ?? null)}`} rows={[[y, two(r[yKey] ?? null), COLORS.teal]]} />
              ))}
            />
            <Line dataKey={yKey} stroke={COLORS.teal} strokeWidth={2} dot={points ? { r: 4, fill: COLORS.teal, stroke: COLORS.surface, strokeWidth: 2 } : false} isAnimationActive={false} />
          </LineChart>
        </Figure>
        <p className="border-t px-1 pt-3 text-sm text-muted">{read}</p>
      </div>
    </Panel>
  );
}

export function Headline({ m }: { m: ModelMetrics["metrics"] }) {
  const { roc_auc, pr_auc } = m.ci95;
  return (
    <StatStrip>
      <Stat
        label="ROC-AUC"
        value={three(m.roc_auc)}
        help="ROC-AUC measures how effectively the model distinguishes between encounters with and without an unplanned ICU transfer. 0.5 is chance and 1 is perfect."
        note={
          <>
            <IntervalMark value={m.roc_auc} low={roc_auc[0]} high={roc_auc[1]} from={0.5} to={1} />
            95% interval {two(roc_auc[0])} to {two(roc_auc[1])}
          </>
        }
      />
      <Stat
        label="PR-AUC"
        value={three(m.pr_auc)}
        help="Precision averaged over all levels of recall. It suits rare outcomes better than ROC-AUC. The thin line marks the value expected by chance."
        note={
          <>
            <IntervalMark value={m.pr_auc} low={pr_auc[0]} high={pr_auc[1]} from={0} to={1} reference={m.prevalence} />
            95% interval {two(pr_auc[0])} to {two(pr_auc[1])}. Chance is {two(m.prevalence)}
          </>
        }
      />
      <Stat
        label="Calibration error"
        value={three(m.calibration.expected_calibration_error)}
        help="Average gap between the predicted probability and how often transfer happened. Lower is better."
        note={`Slope ${two(m.calibration.slope)}, ideal is 1. Brier score ${three(m.calibration.brier)}, or ${three(m.calibration.brier_of_constant_prediction)} if every patient got the average`}
      />
      <Stat label="Test encounters" value={m.n_encounters} note={`${m.n_events} transfers, ${m.n_patients} patients not used for training`} />
    </StatStrip>
  );
}

export function Performance({ m }: { m: ModelMetrics }) {
  const t = m.metrics;
  return (
    <div className="space-y-5">
      <Headline m={t} />
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        <Curve title="ROC curve" read="Each point is a possible threshold. The closer the line runs to the top left, the better the model separates encounters with a transfer from those without." note={`Area ${three(t.roc_auc)}. Dashed: chance`} data={t.roc_curve} x="False positive rate" y="Recall" reference="diagonal" />
        <Curve title="Precision and recall" read="Finding more transfers (moving right) means more false alarms (moving down). Because transfers are rare, even a good model has modest precision." note={`Area ${three(t.pr_auc)}. Dashed: chance`} data={t.pr_curve} x="Recall" y="Precision" reference={t.prevalence} />
        <Curve title="Calibration" read="Compares predicted probability with how often transfer happened. Points on the dashed line mean that a predicted 10% was a transfer about one time in ten." note="Dashed: predictions match reality" data={t.calibration.curve} xKey="predicted" yKey="observed" x="Predicted" y="Observed" reference="diagonal" points />
      </div>
    </div>
  );
}

/** The model against the bedside score that hospitals already use. */
export function Baseline({ m }: { m: ModelMetrics }) {
  const news = m.metrics.news2_reference;
  const methods = [
    { name: "This model", roc: news.model_roc_auc, pr: news.model_pr_auc },
    { name: "NEWS2, the bedside score", roc: news.news2_roc_auc, pr: news.news2_pr_auc },
  ];
  return (
    <Panel>
      <PanelHeader title="Compared with NEWS2" note={`The same ${news.n} test encounters, all with a full NEWS2 score. On simulated data this shows the method works, not that it beats NEWS2 in a hospital.`} />
      <TableFrame label="Comparison with NEWS2">
        <thead>
          <tr>
            <th scope="col">Method</th>
            <th scope="col" className="w-1/3 max-sm:hidden">
              <span className="sr-only">ROC-AUC from 0.5 to 1</span>
            </th>
            <th scope="col" className="num">
              ROC-AUC
            </th>
            <th scope="col" className="num">
              PR-AUC
            </th>
          </tr>
        </thead>
        <tbody>
          {methods.map((r, i) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              <td aria-hidden className="max-sm:hidden">
                <span className={cn("block h-2.5 rounded-r-[3px]", i ? "bg-line-strong" : "bg-teal")} style={{ width: `${Math.max(0, r.roc - 0.5) * 200}%` }} />
              </td>
              <td className="num">{three(r.roc)}</td>
              <td className="num">{three(r.pr)}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
    </Panel>
  );
}

export function Groups({ m }: { m: ModelMetrics }) {
  const { subgroups, roc_auc } = m.metrics;
  const heads = ["Encounters", "Transfers", "ROC-AUC", "Recall", "Predicted", "Observed"];
  return (
    <Panel>
      <PanelHeader title="Performance by patient group" note={`Overall ROC-AUC is ${three(roc_auc)}. Groups with too few transfers are marked, because their figures are unstable.`} />
      <TableFrame label="Performance by group" pin>
        <thead>
          <tr>
            <th scope="col">Group</th>
            {heads.map((h) => (
              <th key={h} scope="col" className="num">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {subgroups.map((g, i) => (
            <tr key={g.group + g.name} className={cn(!g.reliable && "text-muted")}>
              <th scope="row">
                {g.group !== subgroups[i - 1]?.group && <span className="block text-xs font-normal text-muted">{sentence(g.group)}</span>}
                {g.name}
                {!g.reliable && <span className="block text-xs font-normal text-moderate-ink">Too few transfers</span>}
              </th>
              <td className="num">{g.n}</td>
              <td className="num">{g.events}</td>
              <td className="num">{two(g.roc_auc)}</td>
              <td className="num">{two(g.recall)}</td>
              <td className="num">{percent(g.mean_predicted)}</td>
              <td className="num">{percent(g.observed_rate)}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
    </Panel>
  );
}
