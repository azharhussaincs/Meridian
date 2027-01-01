import { CountBars } from "@/components/charts";
import { Panel, PanelHeader } from "@/components/ui/panel";
import type { ModelMetrics, ThresholdMetrics } from "@/types/api";
import { cn, featureName, percent } from "@/utils/format";
import { two } from "./Performance";

/** Counts first, and what each cell means in words. Shaded cells are the correct ones. */
function ConfusionMatrix({ c }: { c: ThresholdMetrics["confusion_matrix"] }) {
  const cell = (n: number, text: string, correct?: boolean) => (
    <td className={cn("border p-3 text-center align-top", correct && "bg-teal-wash")}>
      <span className="block text-xl font-semibold tabular-nums">{n}</span>
      <span className="text-xs text-muted">{text}</span>
    </td>
  );
  const head = "p-2 text-xs font-medium text-muted";
  return (
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">Confusion matrix</caption>
      <thead>
        <tr>
          <td className="w-24" />
          <th scope="col" className={head}>
            Flagged
          </th>
          <th scope="col" className={head}>
            Not flagged
          </th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row" className={cn(head, "pl-0 text-left")}>
            Transferred
          </th>
          {cell(c.tp, "Found", true)}
          {cell(c.fn, "Missed")}
        </tr>
        <tr>
          <th scope="row" className={cn(head, "pl-0 text-left")}>
            Not transferred
          </th>
          {cell(c.fp, "False alarm")}
          {cell(c.tn, "Correctly not flagged", true)}
        </tr>
      </tbody>
    </table>
  );
}

function AtThreshold({ title, m }: { title: string; m: ThresholdMetrics }) {
  const rows = [
    ["Recall", m.recall, "Share of transfers that were flagged"],
    ["Precision", m.precision, "Share of flags that were transfers"],
    ["Specificity", m.specificity, "Share of non-transfers not flagged"],
    ["F1 score", m.f1, "Balance of precision and recall"],
    ["Accuracy", m.accuracy, "Misleading here, because transfers are rare"],
  ] as const;
  return (
    <Panel>
      <PanelHeader title={title} note={`Probability of ${percent(m.threshold)} or more. Flags ${percent(m.flagged_fraction, 0)} of encounters.`} />
      <div className="space-y-5 p-4">
        <ConfusionMatrix c={m.confusion_matrix} />
        <dl className="divide-y border-t text-sm">
          {rows.map(([name, value, text]) => (
            <div key={name} className="flex items-baseline justify-between gap-4 py-2">
              <dt>
                {name} <span className="block text-xs text-muted">{text}</span>
              </dt>
              <dd className="font-semibold tabular-nums">{two(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Panel>
  );
}

export const ThresholdView = ({ m }: { m: ModelMetrics }) => (
  <div className="grid items-start gap-5 lg:grid-cols-2">
    <AtThreshold title="Flagging moderate or high" m={m.metrics.at_moderate_threshold} />
    <AtThreshold title="Flagging high only" m={m.metrics.at_high_threshold} />
  </div>
);

export const Drivers = ({ m }: { m: ModelMetrics }) => (
  <Panel>
    <PanelHeader title="What the model relies on" note="Mean size of each input's effect on the estimate across test patients (mean absolute SHAP). Associations, not causes." />
    <div className="max-w-3xl p-4">
      <CountBars rows={m.metrics.global_importance.map((g) => ({ name: featureName(g.feature), value: g.mean_abs_shap }))} format={(v) => v.toFixed(2)} />
    </div>
  </Panel>
);
