"""All patient lookups go through here, so access scoping lives in one place."""

import uuid
from datetime import datetime

from sqlalchemy import ColumnElement, Select, exists, func, or_, select, true
from sqlalchemy.orm import Session

from app.core.errors import not_found
from app.ml.features import LAB_WINDOW, VITAL_WINDOW, Reading, RecordView
from app.models import (
    Allergy,
    Assessment,
    CareTeamMember,
    Diagnosis,
    Encounter,
    LabResult,
    Medication,
    Observation,
    Patient,
    RiskPrediction,
)
from app.security.deps import Principal
from app.security.permissions import Perm


def visible_to(principal: Principal) -> ColumnElement[bool]:
    if principal.can(Perm.PATIENTS_READ_ALL):
        return true()
    return exists().where(
        CareTeamMember.patient_id == Patient.id, CareTeamMember.user_id == principal.user.id
    )


def get_patient(db: Session, principal: Principal, patient_id: uuid.UUID) -> Patient:
    """404, not 403, for patients outside the caller's list, so their existence is not disclosed."""
    patient = db.scalar(select(Patient).where(Patient.id == patient_id, visible_to(principal)))
    if not patient:
        raise not_found("Patient")
    return patient


def latest_assessment_ids() -> Select:
    """The most recent assessment of each patient."""
    return select(Assessment.id).distinct(Assessment.patient_id).order_by(
        Assessment.patient_id, Assessment.index_time.desc(), Assessment.created_at.desc()
    )  # fmt: skip


SORTS = {
    "name": Patient.family_name, "mrn": Patient.mrn, "age": Patient.birth_date,
    "risk": RiskPrediction.probability, "last_assessment": Assessment.index_time, "updated": Patient.updated_at,
}  # fmt: skip


def search(
    db: Session, principal: Principal, *, q: str | None, category: str | None, status: str | None,
    clinician_id: uuid.UUID | None, diagnosis: str | None, sort: str, descending: bool, page: int, size: int,
) -> tuple[list[tuple[Patient, Assessment | None]], int]:  # fmt: skip
    latest = latest_assessment_ids().subquery()
    base = (
        select(Patient, Assessment)
        .outerjoin(Assessment, (Assessment.patient_id == Patient.id) & Assessment.id.in_(select(latest.c.id)))
        .outerjoin(RiskPrediction, RiskPrediction.assessment_id == Assessment.id)
        .where(visible_to(principal))
    )
    if q:
        term = f"%{q.strip().replace('%', r'\%').replace('_', r'\_')}%"
        base = base.where(or_(
            Patient.mrn.ilike(term), Patient.primary_diagnosis.ilike(term),
            (Patient.given_name + " " + Patient.family_name).ilike(term),
        ))  # fmt: skip
    if category == "none":
        base = base.where(Assessment.id.is_(None))
    elif category:
        base = base.where(RiskPrediction.category == category)
    if status:
        base = base.where(Patient.admission_status == status)
    if clinician_id:
        base = base.where(Patient.assigned_clinician_id == clinician_id)
    if diagnosis:
        base = base.where(Patient.primary_diagnosis == diagnosis)
    total = db.scalar(select(func.count()).select_from(base.with_only_columns(Patient.id).subquery())) or 0
    column = SORTS[sort]
    if sort == "age":  # an older patient has an earlier birth date
        descending = not descending
    order = column.desc().nulls_last() if descending else column.asc().nulls_last()
    rows = db.execute(base.order_by(order, Patient.id).limit(size).offset((page - 1) * size)).unique().all()
    return [(p, a) for p, a in rows], total


def latest_data_time(db: Session, patient_id: uuid.UUID) -> datetime | None:
    times = [
        db.scalar(select(func.max(m.observed_at)).where(m.patient_id == patient_id))
        for m in (Observation, LabResult)
    ]
    return max((t for t in times if t), default=None)


def record_view(db: Session, patient: Patient, index_time: datetime) -> RecordView:
    def readings(model: type, window) -> list[Reading]:
        rows = db.scalars(
            select(model).where(
                model.patient_id == patient.id, model.observed_at <= index_time,
                model.observed_at >= index_time - window,
            )
        )  # fmt: skip
        return [Reading(r.code, r.value, r.observed_at, str(r.id)) for r in rows]

    codes = db.execute(
        select(Diagnosis.code, Diagnosis.id).where(
            Diagnosis.patient_id == patient.id, Diagnosis.status == "active", Diagnosis.code.is_not(None),
            Diagnosis.recorded_on <= index_time.date(),
        )
    )  # fmt: skip
    current = db.scalar(
        select(Encounter.id).where(Encounter.patient_id == patient.id, Encounter.admitted_at <= index_time)
        .order_by(Encounter.admitted_at.desc()).limit(1)
    )  # fmt: skip
    admissions = db.scalars(
        select(Encounter.admitted_at).where(
            Encounter.patient_id == patient.id, Encounter.id != current, Encounter.admitted_at < index_time
        )
    )
    return RecordView(
        patient.birth_date, patient.sex, readings(Observation, VITAL_WINDOW), readings(LabResult, LAB_WINDOW),
        {c: str(i) for c, i in codes}, list(admissions),
    )  # fmt: skip


def chart(db: Session, patient_id: uuid.UUID, limit: int = 600) -> dict[str, list]:
    def rows(model: type, order, n: int | None = None) -> list:
        return list(db.scalars(select(model).where(model.patient_id == patient_id).order_by(order).limit(n)))

    return {
        "encounters": rows(Encounter, Encounter.admitted_at.desc()),
        "diagnoses": rows(Diagnosis, Diagnosis.recorded_on.desc()),
        "medications": rows(Medication, Medication.started_on.desc()),
        "allergies": rows(Allergy, Allergy.substance),
        "observations": rows(Observation, Observation.observed_at.desc(), limit),
        "lab_results": rows(LabResult, LabResult.observed_at.desc(), limit),
    }
