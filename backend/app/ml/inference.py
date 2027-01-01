from dataclasses import dataclass

import pandas as pd

from app.ml.features import FEATURES, LABELS, UNITS, FeatureVector
from app.ml.pipeline import RiskModel


@dataclass(frozen=True)
class Prediction:
    probability: float
    category: str
    interval: tuple[float, float]
    base_value: float
    contributions: list[dict]
    contribution_unit: str
    out_of_range: list[str]


def categorize(probability: float, thresholds: dict) -> str:
    if probability >= thresholds["high"]:
        return "high"
    return "moderate" if probability >= thresholds["moderate"] else "low"


def predict(model: RiskModel, vector: FeatureVector, thresholds: dict) -> Prediction:
    x = pd.DataFrame([vector.values], columns=FEATURES).astype(float)
    probability = float(model.predict(x)[0])
    base, shap_values, unit = model.explain(x)
    contributions = [
        {
            "feature": f, "label": LABELS[f], "value": vector.values[f], "unit": UNITS.get(f),
            "contribution": v, "observed": vector.values[f] is not None,
        }
        for f, v in sorted(shap_values.items(), key=lambda kv: -abs(kv[1]))
    ]  # fmt: skip
    out = [
        f for f, (low, high) in model.training_ranges.items()
        if (v := vector.values[f]) is not None and not low <= v <= high
    ]  # fmt: skip
    return Prediction(
        probability, categorize(probability, thresholds), model.interval(x), base, contributions, unit, out
    )
