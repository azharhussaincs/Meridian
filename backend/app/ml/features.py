"""Feature definitions shared by training and serving, so the two cannot drift apart."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta

OUTCOME = "Unplanned ICU transfer within 48 hours of the index time"
HORIZON = timedelta(hours=48)
VITAL_WINDOW = timedelta(hours=24)
LAB_WINDOW = timedelta(hours=72)


@dataclass(frozen=True)
class Spec:
    label: str
    unit: str
    low: float | None
    high: float | None
    minimum: float
    maximum: float


# Adult reference ranges for display and plausibility checks. Local laboratories differ.
VITALS: dict[str, Spec] = {
    "heart_rate": Spec("Heart rate", "bpm", 51, 90, 20, 250),
    "respiratory_rate": Spec("Respiratory rate", "/min", 12, 20, 4, 70),
    "systolic_bp": Spec("Systolic blood pressure", "mmHg", 111, 219, 40, 280),
    "diastolic_bp": Spec("Diastolic blood pressure", "mmHg", 60, 90, 20, 180),
    "spo2": Spec("Oxygen saturation", "%", 96, 100, 50, 100),
    "temperature": Spec("Temperature", "°C", 36.1, 38.0, 30, 43),
    "supplemental_oxygen": Spec("Supplemental oxygen", "yes/no", None, None, 0, 1),
    "altered_consciousness": Spec("Altered consciousness", "yes/no", None, None, 0, 1),
}
LABS: dict[str, Spec] = {
    "lactate": Spec("Lactate", "mmol/L", 0.5, 2.0, 0.1, 30),
    "creatinine": Spec("Creatinine", "µmol/L", 45, 110, 10, 2000),
    "urea": Spec("Urea", "mmol/L", 2.5, 7.8, 0.5, 100),
    "wbc": Spec("White cell count", "10^9/L", 4.0, 11.0, 0.1, 200),
    "crp": Spec("C-reactive protein", "mg/L", 0, 5, 0, 700),
    "sodium": Spec("Sodium", "mmol/L", 133, 146, 95, 190),
    "potassium": Spec("Potassium", "mmol/L", 3.5, 5.3, 1.5, 10),
    "haemoglobin": Spec("Haemoglobin", "g/L", 120, 170, 20, 250),
    "platelets": Spec("Platelets", "10^9/L", 150, 400, 1, 2000),
    "glucose": Spec("Glucose", "mmol/L", 4.0, 7.8, 0.5, 70),
    "albumin": Spec("Albumin", "g/L", 35, 50, 5, 70),
}
MODEL_VITALS = [v for v in VITALS if v != "diastolic_bp"]
TRENDS = ["heart_rate", "respiratory_rate", "systolic_bp", "spo2"]
COMORBIDITIES = {
    "chronic_kidney_disease": ("Chronic kidney disease", ("N18",)),
    "copd": ("COPD", ("J44",)),
    "heart_failure": ("Heart failure", ("I50",)),
    "diabetes": ("Diabetes", ("E10", "E11")),
    "malignancy": ("Active malignancy", ("C",)),
}
FEATURES: list[str] = [
    "age", "sex_male", *MODEL_VITALS, *[f"{t}_change_24h" for t in TRENDS], *LABS, *COMORBIDITIES,
    "prior_admissions_12m",
]  # fmt: skip
LABELS: dict[str, str] = {
    "age": "Age", "sex_male": "Male sex", "prior_admissions_12m": "Admissions in prior 12 months",
    **{k: v.label for k, v in (VITALS | LABS).items()},
    **{f"{t}_change_24h": f"{VITALS[t].label} change over 24 h" for t in TRENDS},
    **{k: v[0] for k, v in COMORBIDITIES.items()},
}  # fmt: skip
UNITS: dict[str, str] = {
    "age": "years", **{k: v.unit for k, v in (VITALS | LABS).items()},
    **{f"{t}_change_24h": VITALS[t].unit for t in TRENDS},
    "sex_male": "yes/no", **{k: "yes/no" for k in COMORBIDITIES},
}  # fmt: skip


def display(value: float, unit: str | None) -> str:
    if unit == "yes/no":
        return "yes" if value else "no"
    return f"{value:g} {unit or ''}".strip()


@dataclass(frozen=True)
class Reading:
    code: str
    value: float
    at: datetime
    source_id: str | None = None


@dataclass(frozen=True)
class RecordView:
    """The minimum slice of a record the model may see."""

    birth_date: date
    sex: str
    vitals: list[Reading]
    labs: list[Reading]
    active_codes: dict[str, str | None]  # ICD-10 code -> source row
    prior_admissions: list[datetime]


@dataclass(frozen=True)
class FeatureVector:
    values: dict[str, float | None]
    sources: dict[str, list[str]]

    @property
    def missing(self) -> list[str]:
        return [f for f in FEATURES if self.values[f] is None]

    @property
    def completeness(self) -> float:
        return 1 - len(self.missing) / len(FEATURES)


def _series(readings: Iterable[Reading], start: datetime, end: datetime) -> dict[str, list[Reading]]:
    grouped: dict[str, list[Reading]] = defaultdict(list)
    for r in readings:
        if start <= r.at <= end:
            grouped[r.code].append(r)
    for series in grouped.values():
        series.sort(key=lambda r: r.at)
    return grouped


def build_features(record: RecordView, index_time: datetime) -> FeatureVector:
    """Uses only information at or before `index_time`. Absent data stays None and is never guessed."""
    values: dict[str, float | None] = {}
    sources: dict[str, list[str]] = {}

    def put(name: str, value: float | None, readings: Iterable[Reading] = ()) -> None:
        values[name] = None if value is None else round(float(value), 3)
        ids = [r.source_id for r in readings if r.source_id]
        if ids:
            sources[name] = ids

    put("age", int((index_time.date() - record.birth_date).days // 365.25))
    put("sex_male", record.sex == "male")

    vitals = _series(record.vitals, index_time - VITAL_WINDOW, index_time)
    for code in MODEL_VITALS:
        series = vitals.get(code)
        put(code, series[-1].value if series else None, series[-1:] if series else ())
    for code in TRENDS:
        series = vitals.get(code, [])
        # A trend needs readings at least six hours apart to mean anything.
        if len(series) > 1 and series[-1].at - series[0].at >= timedelta(hours=6):
            put(f"{code}_change_24h", series[-1].value - series[0].value, (series[0], series[-1]))
        else:
            put(f"{code}_change_24h", None)

    labs = _series(record.labs, index_time - LAB_WINDOW, index_time)
    for code in LABS:
        series = labs.get(code)
        put(code, series[-1].value if series else None, series[-1:] if series else ())

    for name, (_, prefixes) in COMORBIDITIES.items():
        matches = [c for c in record.active_codes if c.startswith(prefixes)]
        values[name] = float(bool(matches))
        if ids := [record.active_codes[c] for c in matches if record.active_codes[c]]:
            sources[name] = ids

    year_ago = index_time - timedelta(days=365)
    put("prior_admissions_12m", sum(year_ago <= a < index_time for a in record.prior_admissions))
    return FeatureVector(values, sources)
