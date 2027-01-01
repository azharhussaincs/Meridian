import { inWindow, predictionWindow } from "@/utils/window";
import { Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import { RiskBadge, RiskScale } from "@/components/risk";
import { Button } from "@/components/ui/button";
import { Explain } from "@/components/ui/overlay";
import { Panel, PanelHeader } from "@/components/ui/panel";
import { showError } from "@/hooks/useData";
import { api } from "@/services/api";
import type { Assessment, Contribution } from "@/types/api";
import { cn, featureName, formatTime, percent } from "@/utils/format";

function Measure({ label, help, value, children }: { label: string; help: ReactNode; value: ReactNode; children: ReactNode }) {
  return (
    <div className="border-t border-l px-4 py-3.5">
      <dt className="flex items-center gap-1.5 text-sm text-muted">
        {label}
        <Explain label={label}>{help}</Explain>
      </dt>
      <dd className="mt-1 text-lg font-semibold">{value}</dd>
      <dd className="mt-1 text-xs text-muted">{children}</dd>
    </div>
  );
}

/** One cell per model input: filled when it was recorded, hollow when it was missing. */
function InputCells({ items }: { items: Contribution[] }) {
  return (
    <span className="mt-1.5 mb-1 flex gap-px" aria-hidden>
      {[...items]
        .sort((a, b) => Number(b.observed) - Number(a.observed))
        .map((c) => (
          <span
            key={c.feature}
            className={cn("h-2 flex-1 first:rounded-l-sm last:rounded-r-sm", c.observed ? "bg-teal" : "border border-moderate bg-moderate-wash")}
          />
        ))}
    </span>
  );
}

function News2({ news2 }: { news2: NonNullable<Assessment["news2"]> }) {
  const parts = Object.entries(news2.components).filter(([, v]) => v > 0);
  return (
    <>
      <p>National Early Warning Score 2: a published bedside score, calculated by fixed rules and not used by the model.</p>
      <dl className="mt-2.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t pt-2.5">
        {parts.length ? (
          parts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{featureName(k)}</dt>
              <dd className="font-medium tabular-nums">{v}</dd>
            </div>
          ))
        ) : (
          <dt className="text-muted">No measurement scored points</dt>
        )}
      </dl>
    </>
  );
}

/** The model output. Each number has its own label, because they answer different questions. */

export function Estimate({ a }: { a: Assessment }) {
  const [downloading, setDownloading] = useState(false);
  const download = () => {
    setDownloading(true);
    api
      .download(`/assessments/${a.id}/report`, `assessment-${a.mrn}.pdf`)
      .catch(showError)
      .finally(() => setDownloading(false));
  };
  const recorded = a.contributions.filter((c) => c.observed).length;
  const { moderate, high } = a.model.thresholds;
  const rule = { low: `Below ${percent(moderate)}`, moderate: `From ${percent(moderate)} to ${percent(high)}`, high: `${percent(high)} or more` }[a.category];
  return (
    <Panel className="overflow-hidden border-t-[3px] border-t-teal">
      <PanelHeader
        title="Unplanned ICU transfer within 48 hours"
        note={
          <>
            <strong className="font-semibold text-ink">{inWindow(a.index_time, a.open_encounter) ? "Prediction window" : "Historical prediction"}</strong> ·{" "}
            {predictionWindow(a.index_time)}
            <br />
            Run {formatTime(a.created_at)}
          </>
        }
        action={
          <Button size="sm" variant="secondary" loading={downloading} onClick={download}>
            {!downloading && <Download aria-hidden />}
            PDF report
          </Button>
        }
      />
      <div className="grid items-center gap-x-10 gap-y-5 px-5 py-6 md:grid-cols-[auto_minmax(0,1fr)]">
        <div>
          <p className="text-display font-semibold tracking-tighter">{percent(a.probability)}</p>
          <p className="mt-1.5 flex items-center gap-2 text-sm text-muted">
            predicted probability
            <Explain label="this number">
              Among simulated patients given this number, about this share were transferred. It describes a group with similar data, not what will happen to this
              person.
            </Explain>
          </p>
        </div>
        <div>
          <RiskScale probability={a.probability} low={a.interval_low} high={a.interval_high} thresholds={a.model.thresholds} />
          <p className="mt-2 text-xs text-muted">Marker: estimate. Box: model range. The scale is stretched at low values so the thresholds can be told apart.</p>
        </div>
      </div>
      <dl className="-ml-px grid grid-cols-2 lg:grid-cols-4">
        <Measure
          label="Risk category"
          value={<RiskBadge category={a.category} className="text-sm" />}
          help="A label set by fixed cut-offs on the probability. The cut-offs are engineering defaults, not agreed clinical thresholds."
        >
          {rule}
        </Measure>
        <Measure
          label="Model range"
          value={`${percent(a.interval_low)} to ${percent(a.interval_high)}`}
          help="How far the estimate moves when the model is refitted on resampled training data. A narrow range means a stable model. It is not the chance that the prediction is right."
        >
          Model confidence, not accuracy
        </Measure>
        <Measure
          label="Data completeness"
          value={percent(a.data_completeness, 0)}
          help="Share of the model's inputs found in the record. Missing inputs are replaced by typical training values, which pulls the estimate towards average."
        >
          <InputCells items={a.contributions} />
          {recorded} of {a.contributions.length} inputs recorded
        </Measure>
        <Measure
          label="NEWS2"
          value={a.news2 ? a.news2.total : "Not available"}
          help={a.news2 ? <News2 news2={a.news2} /> : "NEWS2 needs a full set of vital signs. At least one is missing."}
        >
          {a.news2 ? `${a.news2.band.charAt(0).toUpperCase()}${a.news2.band.slice(1)} band, calculated separately` : "Vital signs incomplete"}
        </Measure>
      </dl>
      <p className="border-t bg-canvas px-5 py-2.5 text-sm">
        <span className="font-semibold">An estimate, not a diagnosis.</span>{" "}
        <span className="text-muted">It supports a clinician's judgement and must be reviewed by one.</span>
      </p>
    </Panel>
  );
}
