import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Facts, Panel, PanelHeader, Stat, StatStrip } from "@/components/ui/panel";
import { TableFrame } from "@/components/ui/table";
import type { ModelMetrics } from "@/types/api";
import { featureName, formatTime, percent, sentence } from "@/utils/format";
import { Performance, three, two } from "./Performance";
import { InUse } from "./Training";

/** How this version came to be, in the order it happened, with its own numbers. */
function Pipeline({ m }: { m: ModelMetrics }) {
  const { checks, splits } = m.training_data;
  const encounters = splits.train.encounters + splits.validation.encounters + splits.test.encounters;
  const steps: [string, string, string][] = [
    ["Data", `${(checks?.patients ?? 0) || splits.train.patients + splits.validation.patients + splits.test.patients} simulated patients`, `${encounters} hospital encounters with known outcomes`],
    ["Split", "Grouped by patient", `${splits.train.patients} to train, ${splits.validation.patients} to choose, ${splits.test.patients} to test`],
    ["Compare", `${m.metrics.model_comparison.length} algorithms`, "Cross-validated on the training part"],
    ["Choose", sentence(m.algorithm), "The simplest within one standard error of the best"],
    ["Test", `ROC-AUC ${three(m.metrics.roc_auc)}`, `On ${m.metrics.n_encounters} encounters it had never seen`],
  ];
  return (
    <Panel>
      <PanelHeader title="Unplanned ICU transfer within 48 hours" note="The model estimates risk from structured inpatient records. Evaluation uses held-out simulated patients." />
      <ol className="grid sm:grid-cols-2 lg:grid-cols-5">
        {steps.map(([name, main, note], i) => (
          <li key={name} className="relative border-t p-4 first:border-t-0 sm:border-t-0 lg:not-first:border-l">
            <p className="flex items-center gap-2 text-sm font-semibold text-teal-dark">
              <span className="flex size-7 items-center justify-center rounded-full bg-teal-wash text-xs">{i + 1}</span>
              {name}
            </p>
            <p className="mt-3 font-semibold">{main}</p>
            <p className="mt-0.5 text-sm text-muted">{note}</p>
            {i < steps.length - 1 && <ChevronRight className="absolute top-1/2 -right-2.5 z-10 size-5 -translate-y-1/2 rounded-full border bg-surface p-0.5 text-muted max-lg:hidden" aria-hidden />}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function AtHigh({ m }: { m: ModelMetrics }) {
  const t = m.metrics.at_high_threshold;
  return (
    <div>
      <h2 className="mb-3 text-lg font-semibold tracking-tight">
        High-risk classification <span className="ml-1 text-sm font-medium text-muted">Threshold ≥ {percent(t.threshold)}</span>
      </h2>
      <StatStrip>
        <Stat label="Precision" value={two(t.precision)} note="Share of flagged encounters that were transferred" />
        <Stat label="Recall" value={two(t.recall)} note="Share of transfers that were flagged" />
        <Stat label="Specificity" value={two(t.specificity)} note="Share of non-transfers that were not flagged" />
        <Stat label="F1 score" value={two(t.f1)} note="One figure that balances precision and recall" />
      </StatStrip>
    </div>
  );
}

function About({ m }: { m: ModelMetrics }) {
  const rows: [string, ReactNode][] = [
    ["What was trained", `A ${sentence(m.algorithm).toLowerCase()} model that turns structured record data (age, sex, vital signs and their 24-hour change, laboratory results, coded conditions) into a probability.`],
    ["What it predicts", "Whether an inpatient is transferred to intensive care, unplanned, within 48 hours of the assessment."],
    ["What data was used", "Simulated patients only. The generator, not a hospital, decides who deteriorates, so relationships are cleaner than in real records."],
    ["How it was evaluated", "Once, on patients kept apart from training. Intervals come from resampling those patients."],
    ["What it does not show", "Accuracy in real patients. It has not been clinically validated, and its thresholds are engineering defaults that no clinical team has agreed."],
  ];
  return (
    <Panel>
      <PanelHeader title="About this model" />
      <dl className="divide-y">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-x-6 gap-y-0.5 px-4 py-3 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
            <dt className="font-semibold">{k}</dt>
            <dd className="max-w-[75ch] text-muted">{v}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

export const Overview = ({ m }: { m: ModelMetrics }) => (
  <div className="space-y-5">
    <Pipeline m={m} />
    <Performance m={m} />
    <AtHigh m={m} />
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
      <About m={m} />
      <Panel>
        <PanelHeader title="Model card" />
        <div className="p-4">
          <Facts
            items={[
              ["Version", <span key="v">{m.version}{m.is_active && <InUse text="In use" />}</span>],
              ["Algorithm", sentence(m.algorithm)],
              ["Trained", formatTime(m.created_at)],
              ["Prediction target", "Unplanned ICU transfer, 48 hours"],
              ["Dataset", "Simulated cohort"],
              ["Transfers in the test set", `${m.metrics.n_events} of ${m.metrics.n_encounters} (${percent(m.metrics.prevalence)})`],
              ["Moderate threshold", percent(m.thresholds.moderate)],
              ["High threshold", percent(m.thresholds.high)],
              ["Random seed", m.training_data.seed],
            ]}
          />
        </div>
      </Panel>
    </div>
  </div>
);

/** What the training data looked like before the model saw it. */
export function DataQuality({ m }: { m: ModelMetrics }) {
  const checks = m.training_data.checks;
  if (!checks) return null;
  const missing = Object.entries(checks.missing_fraction)
    .filter(([, v]) => v >= 0.001)
    .sort((a, b) => b[1] - a[1]);
  return (
    <Panel>
      <PanelHeader title="Missing values in the training data" note={`${checks.rows} rows, ${checks.duplicate_rows} duplicates. Missing inputs were filled with typical training values.`} />
      <TableFrame label="Missing values">
        <thead>
          <tr>
            <th scope="col">Input</th>
            <th scope="col" className="num">
              Missing
            </th>
          </tr>
        </thead>
        <tbody>
          {missing.map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{featureName(k)}</th>
              <td className="num">{percent(v)}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
    </Panel>
  );
}
