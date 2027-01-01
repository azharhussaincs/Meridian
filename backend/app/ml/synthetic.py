"""Synthetic EMR generator.

Every patient is invented. Distributions are chosen to look clinically plausible and are NOT fitted to real data,
so a model trained here learns this simulator, not real patients.

The outcome is drawn from a latent severity process. The model never sees that process, only noisy measurements of
it, and an unmeasured term keeps the task from being perfectly learnable.
"""

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

import numpy as np

from app.ml.features import LABS, VITALS, Reading, RecordView

COMORBID = {
    "I10": ("Essential hypertension", 0.45), "E11.9": ("Type 2 diabetes mellitus", 0.24),
    "J44.9": ("Chronic obstructive pulmonary disease", 0.15), "I50.9": ("Heart failure", 0.13),
    "N18.3": ("Chronic kidney disease, stage 3", 0.13), "I48.91": ("Atrial fibrillation", 0.14),
    "I25.10": ("Coronary artery disease", 0.17), "C18.9": ("Malignant neoplasm of colon", 0.05),
    "J45.909": ("Asthma", 0.09), "E78.5": ("Hyperlipidaemia", 0.32), "F32.9": ("Depressive disorder", 0.12),
    "E03.9": ("Hypothyroidism", 0.08),
}  # fmt: skip
REQUIRED = {"copd": "J44.9", "hf": "I50.9"}


@dataclass(frozen=True)
class Scenario:
    code: str
    name: str
    reason: str
    ward: str
    weight: float
    severity: float
    effects: dict[str, float]  # shift per unit of severity
    symptoms: tuple[str, ...]
    treatments: tuple[str, ...]


SCENARIOS: dict[str, Scenario] = {
    "pneumonia": Scenario("J18.9", "Community-acquired pneumonia", "Productive cough and fever", "Respiratory", 0.17, 0.15,
        {"respiratory_rate": 2.6, "spo2": -1.7, "temperature": 0.45, "heart_rate": 7, "wbc": 2.8, "crp": 48, "lactate": 0.35, "systolic_bp": -4},
        ("productive cough", "fever", "dyspnoea"), ("amoxicillin", "clarithromycin")),
    "sepsis": Scenario("A41.9", "Sepsis, unspecified organism", "Fever and confusion", "Acute Medicine", 0.10, 0.75,
        {"respiratory_rate": 2.4, "spo2": -0.8, "temperature": 0.5, "heart_rate": 11, "wbc": 3.4, "crp": 62, "lactate": 0.95, "systolic_bp": -10, "creatinine": 24, "platelets": -28},
        ("fever", "confusion", "rigors"), ("piperacillin-tazobactam",)),
    "hf": Scenario("I50.9", "Acute decompensated heart failure", "Worsening breathlessness and ankle swelling", "Cardiology", 0.14, 0.1,
        {"respiratory_rate": 2.5, "spo2": -1.8, "heart_rate": 6, "creatinine": 17, "urea": 2.0, "sodium": -1.6, "systolic_bp": -5, "lactate": 0.25},
        ("dyspnoea", "orthopnoea", "peripheral oedema"), ("furosemide",)),
    "copd": Scenario("J44.1", "COPD with acute exacerbation", "Increasing breathlessness and wheeze", "Respiratory", 0.13, 0.1,
        {"respiratory_rate": 3.0, "spo2": -2.1, "heart_rate": 7, "wbc": 1.5, "crp": 20, "lactate": 0.2},
        ("dyspnoea", "wheeze", "increased sputum"), ("salbutamol", "prednisolone")),
    "aki": Scenario("N17.9", "Acute kidney injury", "Reduced urine output", "Renal", 0.10, 0.15,
        {"creatinine": 72, "urea": 6.0, "potassium": 0.42, "respiratory_rate": 1.2, "heart_rate": 4, "systolic_bp": -5, "lactate": 0.25},
        ("nausea", "fatigue", "reduced urine output"), ("sodium chloride 0.9%",)),
    "gi_bleed": Scenario("K92.2", "Gastrointestinal haemorrhage", "Melaena and dizziness", "Gastroenterology", 0.09, 0.3,
        {"haemoglobin": -14, "heart_rate": 10, "systolic_bp": -9, "urea": 3.2, "lactate": 0.45, "respiratory_rate": 1.0},
        ("melaena", "dizziness", "fatigue"), ("pantoprazole",)),
    "cellulitis": Scenario("L03.90", "Cellulitis", "Spreading redness of the lower leg", "Acute Medicine", 0.12, -0.7,
        {"temperature": 0.3, "wbc": 2.0, "crp": 30, "heart_rate": 4}, ("leg pain", "erythema"), ("flucloxacillin",)),
    "elective": Scenario("M17.9", "Osteoarthritis of knee, elective arthroplasty", "Planned knee replacement", "Orthopaedics", 0.15, -1.0,
        {"haemoglobin": -5, "crp": 22, "heart_rate": 4, "temperature": 0.15}, ("knee pain",), ("enoxaparin",)),
}  # fmt: skip
BASELINE = {
    "heart_rate": (78, 9), "respiratory_rate": (16, 1.7), "systolic_bp": (132, 14), "diastolic_bp": (76, 8),
    "spo2": (96.8, 1.1), "temperature": (36.8, 0.3), "lactate": (1.1, 0.3), "creatinine": (80, 15),
    "urea": (5.6, 1.4), "wbc": (7.4, 1.7), "crp": (6, 4), "sodium": (139, 2.6), "potassium": (4.2, 0.35),
    "haemoglobin": (134, 13), "platelets": (255, 55), "glucose": (6.1, 1.0), "albumin": (39, 4),
}  # fmt: skip
NOISE = {
    "heart_rate": 5, "respiratory_rate": 1.3, "systolic_bp": 7, "diastolic_bp": 5, "spo2": 0.8, "temperature": 0.22,
    "lactate": 0.18, "creatinine": 5, "urea": 0.6, "wbc": 0.8, "crp": 6, "sodium": 1.3, "potassium": 0.2,
    "haemoglobin": 3, "platelets": 14, "glucose": 0.8, "albumin": 1.2,
}  # fmt: skip
DECIMALS = {"temperature": 1, "lactate": 1, "urea": 1, "wbc": 1, "potassium": 1, "glucose": 1}
PANEL_MISSING = {"lactate": 0.45, "albumin": 0.3, "crp": 0.2, "glucose": 0.15}
# These three constants set how separable the outcome is, and so how good any model can look on this cohort.
# Performance figures are therefore a property of the simulator, not evidence about real patients.
OUTCOME_INTERCEPT = -4.1
SEVERITY_SD = 1.15
SEVERITY_WEIGHT = 1.45


@dataclass
class SyntheticEncounter:
    scenario: str
    admitted_at: datetime
    index_time: datetime
    vitals: list[Reading] = field(default_factory=list)
    labs: list[Reading] = field(default_factory=list)
    icu_transfer_at: datetime | None = None
    discharged_at: datetime | None = None
    label: int = 0


@dataclass
class SyntheticPatient:
    key: str
    sex: str
    birth_date: date
    comorbidities: list[str]
    encounters: list[SyntheticEncounter]

    def view(self, position: int) -> RecordView:
        """What was known at the index time of the given encounter."""
        enc = self.encounters[position]
        return RecordView(
            self.birth_date, self.sex, enc.vitals, enc.labs, dict.fromkeys(self.comorbidities),
            [e.admitted_at for e in self.encounters[:position]],
        )  # fmt: skip


def _shape(code: str, value: float) -> float:
    spec = (VITALS | LABS)[code]
    return round(float(np.clip(value, spec.minimum, spec.maximum)), DECIMALS.get(code, 0))


class Generator:
    def __init__(self, seed: int, now: datetime):
        self.rng = np.random.default_rng(seed)
        self.now = now

    def patient(self, key: str, scenario: str | None = None, *, current: bool = False) -> SyntheticPatient:
        rng = self.rng
        age = int(np.clip(rng.normal(66, 16), 19, 96))
        sex = "male" if rng.random() < 0.51 else "female"
        age_factor = np.clip((age - 30) / 40, 0.15, 1.5)
        comorbid = [c for c, (_, p) in COMORBID.items() if rng.random() < p * age_factor]
        n = 1 + int(rng.binomial(3, 0.10 + 0.05 * min(len(comorbid), 5)))
        names, weights = list(SCENARIOS), [s.weight for s in SCENARIOS.values()]
        chosen = [str(rng.choice(names, p=weights)) for _ in range(n)]
        if scenario:
            chosen[-1] = scenario
        for name in chosen:
            if (code := REQUIRED.get(name)) and code not in comorbid:
                comorbid.append(code)

        index = self.now - (timedelta(hours=2) if current else timedelta(days=int(rng.integers(5, 200))))
        indexes = [index]
        for _ in range(n - 1):
            indexes.insert(0, indexes[0] - timedelta(days=int(rng.integers(30, 260))))
        base = self._baseline(comorbid, age)
        encounters = [
            self._encounter(name, at, base, age, comorbid, ongoing=current and i == n - 1)
            for i, (name, at) in enumerate(zip(chosen, indexes, strict=True))
        ]
        birth = (self.now - timedelta(days=int(age * 365.25 + rng.integers(1, 364)))).date()
        return SyntheticPatient(key, sex, birth, comorbid, encounters)

    def _baseline(self, comorbid: list[str], age: int) -> dict[str, float]:
        # Truncated at two standard deviations: nobody's healthy baseline is an extreme value.
        base = {k: m + s * float(np.clip(self.rng.normal(), -2, 2)) for k, (m, s) in BASELINE.items()}
        base["systolic_bp"] += (age - 60) * 0.15 + (8 if "I10" in comorbid else 0)
        if "N18.3" in comorbid:
            base["creatinine"] += 62
            base["urea"] += 4
            base["haemoglobin"] -= 12
        if "J44.9" in comorbid:
            base["spo2"] -= 2.0
        if "E11.9" in comorbid:
            base["glucose"] += 3.2
        if "C18.9" in comorbid:
            base["haemoglobin"] -= 12
            base["albumin"] -= 4
        return base

    def _encounter(
        self, name: str, index: datetime, base: dict, age: int, comorbid: list[str], ongoing: bool
    ) -> SyntheticEncounter:
        rng, sc = self.rng, SCENARIOS[name]
        hours = int(rng.integers(30, 110))
        admitted = index - timedelta(hours=hours)
        severity = rng.normal(sc.severity, SEVERITY_SD)
        slope = rng.normal(0.08 if severity > 0.8 else -0.12, 0.42)  # severity change per 24 h
        enc = SyntheticEncounter(name, admitted, index)

        def sev(at: datetime) -> float:
            return max(severity - slope * (index - at) / timedelta(hours=24), -0.5)

        def value(code: str, s: float) -> float:
            return _shape(code, base[code] + sc.effects.get(code, 0) * max(s, 0) + rng.normal(0, NOISE[code]))

        at = admitted
        while at <= index:
            s = sev(at)
            if rng.random() > 0.03:  # occasional missed observation round
                reading = {c: value(c, s) for c in VITALS if c in BASELINE}
                reading["diastolic_bp"] = min(reading["diastolic_bp"], reading["systolic_bp"] - 15)
                on_oxygen = reading["spo2"] < 93 or (s > 1.5 and rng.random() < 0.6)
                if on_oxygen:
                    reading["spo2"] = min(100, reading["spo2"] + 2)
                reading["supplemental_oxygen"] = float(on_oxygen)
                confusion = 0.24 if name == "sepsis" else 0.08
                reading["altered_consciousness"] = float(rng.random() < confusion * max(s - 1.0, 0))
                enc.vitals += [Reading(c, float(v), at) for c, v in reading.items()]
            at += timedelta(hours=6)

        at = admitted + timedelta(hours=1)
        while at <= index:
            s = sev(at)
            enc.labs += [
                Reading(c, value(c, s), at) for c in LABS if rng.random() >= PANEL_MISSING.get(c, 0.05)
            ]
            at += timedelta(hours=24)

        burden = sum(c in comorbid for c in ("N18.3", "J44.9", "I50.9", "C18.9", "E11.9"))
        s = max(severity, -0.5)
        logit = (
            OUTCOME_INTERCEPT + SEVERITY_WEIGHT * s + 1.5 * slope + 0.018 * (age - 65) + 0.22 * burden
            + 0.75 * max(s - 1.2, 0) * (name in ("sepsis", "pneumonia", "copd"))
            + rng.normal(0, 0.55)  # factors nobody measured
        )  # fmt: skip
        if not ongoing:
            enc.label = int(rng.random() < 1 / (1 + math.exp(-logit)))
            if enc.label:
                enc.icu_transfer_at = index + timedelta(hours=float(rng.uniform(2, 47)))
            enc.discharged_at = index + timedelta(days=float(rng.uniform(2, 5) + 4 * enc.label))
        return enc


def training_cohort(n: int, seed: int, now: datetime) -> list[SyntheticPatient]:
    generator = Generator(seed, now)
    return [generator.patient(f"TRN-{i:06d}") for i in range(n)]
