"""Runs the predictive model and turns its output into a reviewable, reproducible assessment."""

import uuid
from datetime import datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.ml import registry
from app.ml.features import FEATURES, LABELS, LABS, build_features
from app.ml.inference import Prediction, predict
from app.ml.news2 import news2
from app.models import (
    Alert,
    Assessment,
    Encounter,
    EvidenceReference,
    LabResult,
    ModelVersion,
    Observation,
    Patient,
    RiskPrediction,
    utcnow,
)
from app.rag.facts import fmt
from app.repositories import patients as repo

MIN_COMPLETENESS = 0.5


def priority(category: str, score: dict | None, completeness: float) -> tuple[str, list[str]]:
    """Transparent rules for how soon a clinician should look. This is not another risk estimate."""
    reasons = []
    level = {"low": 0, "moderate": 1, "high": 2}[category]
    if level:
        reasons.append(f"Model risk category is {category}")
    if score and score["total"] >= 7:
        level = 2
        reasons.append(f"NEWS2 is {score['total']} (7 or more)")
    elif score and score["total"] >= 5:
        level = max(level, 1)
        reasons.append(f"NEWS2 is {score['total']} (5 or 6)")
    elif score and score["band"] == "low-medium":
        level = max(level, 1)
        reasons.append("One NEWS2 measurement scores 3")
    if completeness < 0.7:
        level = max(level, 1)
        reasons.append(f"Only {completeness:.0%} of the model's inputs are available")
    return ("routine", "soon", "urgent")[level], reasons or ["No rule raised the priority"]


def uncertainty(
    p: Prediction, completeness: float, index_time: datetime, now: datetime, thresholds: dict
) -> list[str]:
    notes = []
    low, high = p.interval
    if any(low < thresholds[t] <= high for t in ("moderate", "high")):
        notes.append(
            "The model's interval crosses a category threshold, so the category could change with small differences in training data."
        )
    if completeness < 0.85:
        notes.append(f"{1 - completeness:.0%} of inputs are missing and were replaced by typical values.")
    if p.out_of_range:
        notes.append(
            "Outside the range seen in training: "
            + ", ".join(LABELS[f].lower() for f in p.out_of_range)
            + "."
        )
    if now - index_time > timedelta(hours=24):
        notes.append(
            f"The latest data is from {index_time:%d %b %Y %H:%M} UTC, more than 24 hours before this assessment was run."
        )
    return notes


def run(
    db: Session, patient: Patient, user_id: uuid.UUID | None, *, index_time: datetime | None = None,
    origin: str = "clinician", model: ModelVersion | None = None,
) -> Assessment:  # fmt: skip
    version = model or registry.active_model(db)
    risk_model = registry.load(version)
    now = utcnow()
    # Assessed as of the latest data, so an old record is judged on its own terms and its age is reported.
    index_time = index_time or repo.latest_data_time(db, patient.id)
    if not index_time:
        raise AppError(422, "no_data", "This patient has no vital signs or laboratory results to assess")
    index_time = min(index_time, now)
    vector = build_features(repo.record_view(db, patient, index_time), index_time)
    if vector.completeness < MIN_COMPLETENESS:
        raise AppError(
            422,
            "insufficient_data",
            f"Only {vector.completeness:.0%} of the model's inputs are available. At least {MIN_COMPLETENESS:.0%} are needed.",
        )

    result = predict(risk_model, vector, version.thresholds)
    score = news2(vector.values)
    level, reasons = priority(result.category, score, vector.completeness)
    encounter = db.scalar(
        select(Encounter).where(Encounter.patient_id == patient.id, Encounter.admitted_at <= index_time)
        .order_by(Encounter.admitted_at.desc()).limit(1)
    )  # fmt: skip
    if encounter and not encounter.discharged_at and encounter.icu_transfer_at:
        raise AppError(
            422, "already_in_icu", "This patient is already in ICU, so the prediction does not apply"
        )
    assessment = Assessment(
        patient_id=patient.id, encounter_id=encounter.id if encounter else None, created_by_id=user_id,
        index_time=index_time, origin=origin, review_priority=level, priority_reasons=reasons, news2=score,
        data_completeness=vector.completeness, missing_information=[LABELS[f] for f in vector.missing],
        uncertainty_notes=uncertainty(result, vector.completeness, index_time, now if origin == "clinician" else index_time, version.thresholds),
    )  # fmt: skip
    assessment.prediction = RiskPrediction(
        model_version_id=version.id, probability=result.probability, category=result.category,
        interval_low=result.interval[0], interval_high=result.interval[1], features=vector.values,
        feature_sources=vector.sources, contributions=result.contributions, base_value=result.base_value,
        contribution_unit=result.contribution_unit,
    )  # fmt: skip
    assessment.prediction.model_version = version
    assessment.evidence = _evidence(db, result, vector.sources)
    db.add(assessment)
    db.flush()
    if result.category == "high" and origin in ("clinician", "seed_latest"):
        # One open alert per patient: a newer high result replaces the older alert.
        db.execute(delete(Alert).where(Alert.patient_id == patient.id, Alert.acknowledged_at.is_(None)))
        db.add(Alert(
            patient_id=patient.id, assessment_id=assessment.id, severity="high",
            title="High risk category", message=f"{patient.mrn}: assessment needs clinical review. {reasons[0]}.",
        ))  # fmt: skip
    return assessment


def _evidence(db: Session, result: Prediction, sources: dict[str, list[str]]) -> list[EvidenceReference]:
    """The recorded observations behind the ten strongest contributions."""
    top = [c for c in result.contributions if c["feature"] in sources][:10]
    ids = [uuid.UUID(i) for c in top for i in sources[c["feature"]]]
    rows = {}
    for table in (Observation, LabResult):
        rows |= {str(r.id): r for r in db.scalars(select(table).where(table.id.in_(ids)))}
    out = []
    for c in top:
        found = [rows[i] for i in sources[c["feature"]] if i in rows]
        if found:
            kind = "lab" if c["feature"] in LABS else "vital"
            excerpt = "; ".join(
                f"{('yes' if r.value else 'no') if r.unit == 'yes/no' else f'{fmt(r.value)} {r.unit}'} at {r.observed_at:%Y-%m-%d %H:%M} UTC"
                for r in found
            )
        else:
            kind, excerpt = "diagnosis", f"{c['label']} is on the active diagnosis list"
        doc = next((r.source_document_id for r in found if r.source_document_id), None)
        out.append(EvidenceReference(
            label=f"F{FEATURES.index(c['feature']) + 1:02d}", source_type=kind, source_ids=sources[c["feature"]],
            document_id=doc, title=c["label"], excerpt=excerpt, recorded_at=found[-1].observed_at if found else None,
        ))  # fmt: skip
    return out
