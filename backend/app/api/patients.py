import secrets
import uuid
from datetime import UTC, date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.ml.features import LABS, VITALS
from app.models import Assessment, CareTeamMember, Encounter, Observation, Patient, Role, User, utcnow
from app.repositories import patients as repo
from app.schemas.api import ClinicianOut, Page, PatientDetail, PatientIn, PatientRow, ReadingOut, VitalsIn
from app.security.deps import Db, Principal, require
from app.security.permissions import Perm
from app.services import audit

router = APIRouter(prefix="/patients", tags=["Patients"])
Reader = Annotated[Principal, Depends(require(Perm.PATIENTS_READ))]
Writer = Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.PATIENTS_WRITE))]


def age_on(birth: date, today: date) -> int:
    return today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))


def to_row(p: Patient, a: Assessment | None) -> dict:
    return {
        "id": p.id, "mrn": p.mrn, "full_name": p.full_name, "given_name": p.given_name, "family_name": p.family_name,
        "birth_date": p.birth_date, "age": age_on(p.birth_date, datetime.now(UTC).date()), "sex": p.sex,
        "admission_status": p.admission_status, "primary_diagnosis": p.primary_diagnosis,
        "assigned_clinician": p.assigned_clinician, "is_synthetic": p.is_synthetic,
        "risk_category": a.prediction.category if a else None,
        "risk_probability": a.prediction.probability if a else None,
        "review_priority": a.review_priority if a else None, "review_status": a.review_status if a else None,
        "assessment_open_encounter": bool(a and a.open_encounter),
        "last_assessment_id": a.id if a else None, "last_assessment_at": a.index_time if a else None,
    }  # fmt: skip


@router.get("", response_model=Page[PatientRow])
def list_patients(
    db: Db, principal: Reader,
    q: Annotated[str | None, Query(max_length=100)] = None,
    category: Literal["low", "moderate", "high", "none"] | None = None,
    status: Literal["inpatient", "outpatient", "discharged"] | None = None,
    clinician_id: uuid.UUID | None = None,
    diagnosis: Annotated[str | None, Query(max_length=200)] = None,
    sort: Literal["name", "mrn", "age", "risk", "last_assessment", "updated"] = "risk",
    order: Literal["asc", "desc"] = "desc",
    page: Annotated[int, Query(ge=1)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 20,
):  # fmt: skip
    rows, total = repo.search(
        db, principal, q=q, category=category, status=status, clinician_id=clinician_id, diagnosis=diagnosis,
        sort=sort,
        descending=order == "desc", page=page, size=size,
    )  # fmt: skip
    return {"items": [to_row(p, a) for p, a in rows], "total": total, "page": page, "size": size}


@router.get("/diagnoses", response_model=list[str])
def diagnoses(db: Db, principal: Reader):
    """The primary diagnoses of the patients the caller may see, for the registry filter."""
    return db.scalars(
        select(Patient.primary_diagnosis).distinct()
        .where(repo.visible_to(principal), Patient.primary_diagnosis.is_not(None))
        .order_by(Patient.primary_diagnosis)
    ).all()  # fmt: skip


@router.get("/clinicians", response_model=list[ClinicianOut])
def clinicians(db: Db, _: Reader):
    return db.scalars(
        select(User).join(Role).where(Role.name == "clinician", User.is_active).order_by(User.full_name)
    ).all()


def _set_team(db: Session, patient: Patient, *user_ids: uuid.UUID | None) -> None:
    for user_id in {u for u in user_ids if u}:
        if not db.get(CareTeamMember, (patient.id, user_id)):
            db.add(CareTeamMember(patient_id=patient.id, user_id=user_id))


def _check_clinician(db: Session, user_id: uuid.UUID | None) -> None:
    if user_id:
        user = db.get(User, user_id)
        if not user or user.role.name != "clinician" or not user.is_active:
            raise AppError(422, "invalid_clinician", "Choose an active clinician")


@router.post("", response_model=PatientRow, status_code=201)
def create_patient(body: PatientIn, db: Db, principal: Writer):
    _check_clinician(db, body.assigned_clinician_id)
    for _ in range(5):
        patient = Patient(mrn=f"SYN-{secrets.randbelow(900000) + 100000}", **body.model_dump())
        try:
            with db.begin_nested():
                db.add(patient)
            break
        except IntegrityError:  # the random number was already used
            continue
    else:
        raise AppError(503, "unavailable", "Could not allocate a patient number")
    _set_team(db, patient, principal.user.id, body.assigned_clinician_id)
    audit.record(db, principal.user.id, "patient.create", "patient", patient.id, patient_id=patient.id)
    db.commit()
    db.refresh(patient)
    return to_row(patient, None)


def _latest(db: Session, patient_id: uuid.UUID) -> Assessment | None:
    return db.scalar(
        select(Assessment).where(Assessment.patient_id == patient_id)
        .order_by(Assessment.index_time.desc(), Assessment.created_at.desc()).limit(1)
    )  # fmt: skip


def _reading(r, specs: dict) -> ReadingOut:
    spec = specs[r.code]
    return ReadingOut(
        id=r.id, code=r.code, label=spec.label, value=r.value, unit=r.unit, ref_low=spec.low, ref_high=spec.high,
        observed_at=r.observed_at, source_document_id=r.source_document_id,
    )  # fmt: skip


@router.get("/{patient_id}", response_model=PatientDetail)
def get_patient(patient_id: uuid.UUID, db: Db, principal: Reader):
    p = repo.get_patient(db, principal, patient_id)
    c = repo.chart(db, p.id)
    audit.record(db, principal.user.id, "patient.view", "patient", p.id, patient_id=p.id)
    db.commit()
    return {
        **to_row(p, _latest(db, p.id)), "scenario": p.scenario,
        **{k: c[k] for k in ("encounters", "diagnoses", "medications", "allergies")},
        "vitals": [_reading(r, VITALS) for r in c["observations"]], "labs": [_reading(r, LABS) for r in c["lab_results"]],
    }  # fmt: skip


@router.put("/{patient_id}", response_model=PatientRow)
def update_patient(patient_id: uuid.UUID, body: PatientIn, db: Db, principal: Writer):
    patient = repo.get_patient(db, principal, patient_id)
    _check_clinician(db, body.assigned_clinician_id)
    changed = [k for k, v in body.model_dump().items() if getattr(patient, k) != v]
    for key in changed:
        setattr(patient, key, getattr(body, key))
    _set_team(db, patient, body.assigned_clinician_id)
    audit.record(
        db, principal.user.id, "patient.update", "patient", patient.id, patient_id=patient.id, fields=changed
    )
    db.commit()
    db.refresh(patient)
    return to_row(patient, _latest(db, patient.id))


@router.post("/{patient_id}/vitals", status_code=201)
def add_vitals(
    patient_id: uuid.UUID, body: VitalsIn, db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.RECORDS_UPLOAD))],
):  # fmt: skip
    if body.diastolic_bp >= body.systolic_bp:
        raise AppError(422, "invalid_bp", "Diastolic pressure must be lower than systolic")
    patient = repo.get_patient(db, principal, patient_id)
    encounter = db.scalar(
        select(Encounter.id).where(Encounter.patient_id == patient.id, Encounter.discharged_at.is_(None))
        .order_by(Encounter.admitted_at.desc()).limit(1)
    )  # fmt: skip
    readings = body.model_dump(exclude={"observed_at"})
    db.add_all(
        Observation(
            patient_id=patient.id,
            encounter_id=encounter,
            code=c,
            value=float(v),
            unit=VITALS[c].unit,
            observed_at=body.observed_at,
        )
        for c, v in readings.items()
    )
    patient.updated_at = utcnow()
    audit.record(db, principal.user.id, "vitals.create", "patient", patient.id, patient_id=patient.id)
    db.commit()
    return {"recorded": len(readings)}
