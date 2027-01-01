"""Aggregates over the patients the caller may see. Analysts see totals for everyone, never patient rows."""

from datetime import timedelta

from sqlalchemy import Date, case, cast, func, select
from sqlalchemy.orm import Session

from app.ml.features import UNITS
from app.models import (
    Alert,
    Assessment,
    AuditEvent,
    Encounter,
    ModelVersion,
    Patient,
    RiskPrediction,
    User,
    utcnow,
)
from app.repositories.patients import latest_assessment_ids, visible_to
from app.security.deps import Principal
from app.security.permissions import Perm


def _scope(principal: Principal):
    if principal.can(Perm.PATIENTS_READ):
        return select(Patient.id).where(visible_to(principal))
    return select(Patient.id)


def risk_distribution(db: Session, principal: Principal) -> dict[str, int]:
    rows = db.execute(
        select(RiskPrediction.category, func.count())
        .join(Assessment, Assessment.id == RiskPrediction.assessment_id)
        .where(Assessment.id.in_(latest_assessment_ids()), Assessment.patient_id.in_(_scope(principal)))
        .group_by(RiskPrediction.category)
    ).all()
    counts = {"low": 0, "moderate": 0, "high": 0} | {c: n for c, n in rows}
    total = db.scalar(select(func.count()).select_from(_scope(principal).subquery())) or 0
    return counts | {"unassessed": total - sum(counts.values()), "total": total}


def cohort(principal: Principal, status: str | None, days: int | None = None):
    scope = _scope(principal)
    if status:
        scope = scope.where(Patient.admission_status == status)
    if days:
        scope = scope.where(
            Patient.id.in_(
                select(Assessment.patient_id).where(Assessment.index_time >= utcnow() - timedelta(days=days))
            )
        )
    return scope


def risk_trend(db: Session, principal: Principal, days: int = 14, status: str | None = None) -> list[dict]:
    day = cast(func.timezone("UTC", Assessment.index_time), Date)
    # One value per patient per day, so frequently assessed patients do not dominate.
    daily = (
        select(day.label("day"), RiskPrediction.category, RiskPrediction.probability)
        .distinct(day, Assessment.patient_id)
        .join(RiskPrediction, RiskPrediction.assessment_id == Assessment.id)
        .where(
            Assessment.patient_id.in_(cohort(principal, status)),
            Assessment.index_time >= utcnow() - timedelta(days=days),
        )
        .order_by(day, Assessment.patient_id, Assessment.index_time.desc())
        .subquery()
    )
    rows = db.execute(
        select(
            daily.c.day, func.count(), func.avg(daily.c.probability),
            *[func.sum(case((daily.c.category == c, 1), else_=0)) for c in ("low", "moderate", "high")],
        ).group_by(daily.c.day).order_by(daily.c.day)
    )  # fmt: skip
    return [
        {
            "date": d.isoformat(),
            "assessed": n,
            "mean_probability": float(m),
            "low": low,
            "moderate": mod,
            "high": high,
        }
        for d, n, m, low, mod, high in rows
    ]


def raising(p: RiskPrediction, limit: int = 3) -> list[dict]:
    """The recorded values that raised this estimate most, strongest first."""
    found = [c for c in p.contributions if c["observed"] and c["contribution"] > 0]
    found.sort(key=lambda c: -c["contribution"])
    return [
        {"label": c["label"], "value": c["value"], "unit": UNITS.get(c["feature"])} for c in found[:limit]
    ]


def dashboard(db: Session, principal: Principal) -> dict:
    scope = _scope(principal)
    dist = risk_distribution(db, principal)
    latest = latest_assessment_ids()
    now = utcnow()
    active = (
        select(Assessment.id)
        .join(Patient, Patient.id == Assessment.patient_id)
        .join(Encounter, Encounter.id == Assessment.encounter_id)
        .where(
            Patient.id.in_(scope),
            Assessment.id.in_(latest),
            Patient.admission_status == "inpatient",
            Encounter.patient_id == Patient.id,
            Encounter.admitted_at <= Assessment.index_time,
            Encounter.discharged_at.is_(None),
            Encounter.icu_transfer_at.is_(None),
            Assessment.index_time > now - timedelta(hours=48),
            Assessment.index_time <= now,
        )
    )
    pending = active.where(Assessment.review_status == "pending", Assessment.review_priority != "routine")
    needs_review = db.scalar(select(func.count()).select_from(pending.subquery()))
    inpatients = db.scalar(
        select(func.count()).where(Patient.id.in_(scope), Patient.admission_status == "inpatient")
    )
    completed, reviewed = db.execute(
        select(func.count(), func.count().filter(Assessment.review_status != "pending"))
        .where(Assessment.patient_id.in_(scope))
    ).one()  # fmt: skip
    model = db.scalar(select(ModelVersion).where(ModelVersion.is_active))
    out = {
        "generated_at": now, "active_assessed": db.scalar(select(func.count()).select_from(active.subquery())),
        "latest_assessment_at": db.scalar(select(func.max(Assessment.index_time)).where(Assessment.patient_id.in_(scope))),
        "model": model and {"version": model.version, "algorithm": model.algorithm, "trained_at": model.created_at},
        "total_patients": dist["total"], "inpatients": inpatients, "needs_review": needs_review,
        "assessments": {"completed": completed, "reviewed": reviewed},
        "risk_distribution": dist, "risk_trend": risk_trend(db, principal),
        "recent_assessments": [], "review_queue": [], "alerts": [], "activity": [],
    }  # fmt: skip
    if not principal.can(Perm.PATIENTS_READ):
        return out

    base = (
        select(Assessment, Patient)
        .join(Patient, Patient.id == Assessment.patient_id)
        .where(Patient.id.in_(scope))
    )
    recent = db.execute(
        base.where(Assessment.id.in_(latest)).order_by(Assessment.index_time.desc(), Assessment.id).limit(8)
    ).unique()
    queue = db.execute(
        base.join(RiskPrediction, RiskPrediction.assessment_id == Assessment.id)
        .where(Assessment.id.in_(pending))
        .order_by(case((Assessment.review_priority == "urgent", 0), else_=1), RiskPrediction.probability.desc(), Assessment.id)
    ).unique()  # fmt: skip

    def brief(a: Assessment, p: Patient) -> dict:
        return {
            "assessment_id": a.id, "patient_id": p.id, "mrn": p.mrn, "patient_name": p.full_name,
            "primary_diagnosis": p.primary_diagnosis, "probability": a.prediction.probability,
            "category": a.prediction.category, "review_priority": a.review_priority, "review_status": a.review_status,
            "open_encounter": a.open_encounter and p.admission_status == "inpatient", "ward": a.encounter.ward if a.encounter else None,
            "created_at": a.created_at, "index_time": a.index_time, "reasons": a.priority_reasons, "factors": raising(a.prediction),
        }  # fmt: skip

    out["recent_assessments"] = [brief(a, p) for a, p in recent]
    out["review_queue"] = [brief(a, p) for a, p in queue]
    out["alerts"] = alerts(db, principal, limit=6)
    out["activity"] = activity(db, principal)
    return out


def alerts(db: Session, principal: Principal, limit: int = 30, open_only: bool = True) -> list[dict]:
    query = (
        select(Alert, Patient, Assessment)
        .join(Patient, Patient.id == Alert.patient_id)
        .outerjoin(Assessment, Assessment.id == Alert.assessment_id)
        .where(Patient.id.in_(_scope(principal)))
    )
    if open_only:
        query = query.where(Alert.acknowledged_at.is_(None))
    rows = db.execute(query.order_by(Alert.created_at.desc(), Alert.id).limit(limit)).unique()
    return [
        {
            "id": a.id, "patient_id": p.id, "patient_name": p.full_name, "mrn": p.mrn, "assessment_id": a.assessment_id,
            "index_time": s.index_time if s else None, "open_encounter": bool(s and s.open_encounter and p.admission_status == "inpatient"),
            "severity": a.severity, "title": a.title, "message": a.message, "created_at": a.created_at,
            "acknowledged_at": a.acknowledged_at, "category": s.prediction.category if s else None,
            "probability": s.prediction.probability if s else None, "review_status": s.review_status if s else None,
        }
        for a, p, s in rows
    ]  # fmt: skip


ACTIVITY = {
    "patient.create": "created a patient record", "patient.update": "updated patient details",
    "document.upload": "uploaded a document", "assessment.run": "ran a risk assessment",
    "assessment.review": "reviewed an assessment", "entity.review": "reviewed extracted information",
    "ai.ask": "asked a question about the record", "ai.summarize": "requested a summary",
}  # fmt: skip


def activity(db: Session, principal: Principal, limit: int = 10) -> list[dict]:
    rows = db.execute(
        select(AuditEvent, User.full_name, Patient).join(User, User.id == AuditEvent.user_id)
        .join(Patient, Patient.id == AuditEvent.patient_id)
        .where(AuditEvent.action.in_(ACTIVITY), AuditEvent.outcome == "success", Patient.id.in_(_scope(principal)))
        .order_by(AuditEvent.created_at.desc()).limit(limit)
    ).unique()  # fmt: skip
    events = [
        {
            "at": e.created_at,
            "actor": name,
            "text": ACTIVITY[e.action],
            "patient_id": p.id,
            "patient_name": p.full_name,
        }
        for e, name, p in rows
    ]
    encounters = db.execute(
        select(Encounter, Patient).join(Patient, Patient.id == Encounter.patient_id)
        .where(Patient.id.in_(_scope(principal))).order_by(Encounter.admitted_at.desc()).limit(limit)
    ).unique()  # fmt: skip
    events += [
        {
            "at": e.admitted_at,
            "actor": None,
            "text": f"admitted to {e.ward}",
            "patient_id": p.id,
            "patient_name": p.full_name,
        }
        for e, p in encounters
    ]
    return sorted(events, key=lambda e: e["at"], reverse=True)[:limit]


def population(
    db: Session,
    principal: Principal,
    days: int | None = None,
    status: str | None = None,
    assessed_only: bool = False,
) -> dict:
    scope = cohort(principal, status, days if assessed_only else None)
    age = func.date_part("year", func.age(Patient.birth_date))
    band = case(
        (age < 40, "Under 40"),
        (age < 55, "40-54"),
        (age < 70, "55-69"),
        (age < 85, "70-84"),
        else_="85 and over",
    )
    where = Patient.id.in_(scope)

    def counts(column) -> list[dict]:
        rows = db.execute(
            select(column, func.count()).where(where).group_by(column).order_by(func.count().desc())
        )
        return [{"name": k or "Not recorded", "count": n} for k, n in rows]

    order = ["Under 40", "40-54", "55-69", "70-84", "85 and over"]
    categories = ("low", "moderate", "high")

    def risk_by(column) -> list[dict]:
        rows = db.execute(
            select(
                column, func.count(), func.avg(RiskPrediction.probability),
                *[func.count().filter(RiskPrediction.category == c) for c in categories],
            )
            .join(Assessment, (Assessment.patient_id == Patient.id) & Assessment.id.in_(latest_assessment_ids()))
            .join(RiskPrediction, RiskPrediction.assessment_id == Assessment.id)
            .where(where).group_by(column).order_by(func.avg(RiskPrediction.probability).desc())
        )  # fmt: skip
        return [
            {"name": k or "Not recorded", "count": n, "mean_probability": float(m), **dict(zip(categories, split, strict=True))}
            for k, n, m, *split in rows
        ]  # fmt: skip

    reviews = (
        select(RiskPrediction.category, Assessment.review_status, func.count())
        .join(RiskPrediction, RiskPrediction.assessment_id == Assessment.id)
        .where(Assessment.patient_id.in_(scope))
        .group_by(RiskPrediction.category, Assessment.review_status)
    )
    if days:
        reviews = reviews.where(Assessment.index_time >= utcnow() - timedelta(days=days))
    return {
        "age_bands": sorted(counts(band), key=lambda c: order.index(c["name"])),
        "sex": counts(Patient.sex), "admission_status": counts(Patient.admission_status),
        "by_diagnosis": risk_by(Patient.primary_diagnosis),
        "by_age": sorted(risk_by(band), key=lambda c: order.index(c["name"])),
        "reviews": [{"category": c, "status": s, "count": n} for c, s, n in db.execute(reviews)],
    }  # fmt: skip
