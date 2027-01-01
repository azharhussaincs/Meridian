import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError, not_found
from app.ml.features import UNITS
from app.models import Alert, Assessment, AuditEvent, LLMSummary, Patient, User, utcnow
from app.repositories import patients as repo
from app.schemas.api import AssessmentDetail, AssessmentEvent, AssessmentIn, AssessmentRow, ReviewIn
from app.security.deps import Db, Principal, require
from app.security.permissions import Perm
from app.services import assessments, audit
from app.services.reports import assessment_pdf

router = APIRouter(tags=["Clinical assessment"])
Reader = Annotated[Principal, Depends(require(Perm.PATIENTS_READ))]


def row(a: Assessment) -> dict:
    p = a.prediction
    return {
        "encounter_id": a.encounter_id, "open_encounter": a.open_encounter,
        "id": a.id, "patient_id": a.patient_id, "index_time": a.index_time, "created_at": a.created_at, "origin": a.origin,
        "probability": p.probability, "category": p.category, "interval_low": p.interval_low,
        "interval_high": p.interval_high, "data_completeness": a.data_completeness,
        "news2_total": a.news2["total"] if a.news2 else None, "review_priority": a.review_priority,
        "review_status": a.review_status, "model_version": p.model_version.version,
        "created_by": a.created_by.full_name if a.created_by else None,
    }  # fmt: skip


def latest_summary(db: Session, assessment_id: uuid.UUID) -> LLMSummary | None:
    return db.scalar(
        select(LLMSummary)
        .where(LLMSummary.assessment_id == assessment_id)
        .order_by(LLMSummary.created_at.desc())
        .limit(1)
    )


def detail(db: Session, a: Assessment, patient: Patient) -> dict:
    p = a.prediction
    return {
        **row(a), "patient_name": patient.full_name, "mrn": patient.mrn, "news2": a.news2,
        "priority_reasons": a.priority_reasons, "missing_information": a.missing_information,
        "uncertainty_notes": a.uncertainty_notes, "contributions": [{**c, "unit": UNITS.get(c["feature"])} for c in p.contributions],
        "contribution_unit": p.contribution_unit, "base_value": p.base_value, "model": p.model_version,
        "evidence": a.evidence, "summary": latest_summary(db, a.id),
        "reviewed_by": a.reviewed_by.full_name if a.reviewed_by else None, "reviewed_at": a.reviewed_at,
        "review_note": a.review_note,
    }  # fmt: skip


def get_assessment(db: Session, principal: Principal, assessment_id: uuid.UUID) -> tuple[Assessment, Patient]:
    a = db.get(Assessment, assessment_id)
    if not a:
        raise not_found("Assessment")
    try:
        return a, repo.get_patient(db, principal, a.patient_id)
    except AppError as exc:
        raise not_found("Assessment") from exc


@router.post("/assessments", response_model=AssessmentDetail, status_code=201)
def run(
    body: AssessmentIn,
    db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.ASSESSMENTS_RUN))],
):
    patient = repo.get_patient(db, principal, body.patient_id)
    a = assessments.run(db, patient, principal.user.id)
    audit.record(
        db,
        principal.user.id,
        "assessment.run",
        "assessment",
        a.id,
        patient_id=patient.id,
        model=a.prediction.model_version.version,
    )
    db.commit()
    return detail(db, a, patient)


@router.get("/assessments/{assessment_id}", response_model=AssessmentDetail)
def read(assessment_id: uuid.UUID, db: Db, principal: Reader):
    a, patient = get_assessment(db, principal, assessment_id)
    audit.record(db, principal.user.id, "assessment.view", "assessment", a.id, patient_id=patient.id)
    db.commit()
    return detail(db, a, patient)


@router.get("/assessments/{assessment_id}/history", response_model=list[AssessmentEvent])
def events(assessment_id: uuid.UUID, db: Db, principal: Reader):
    """Who ran, summarised, reviewed or exported this assessment. Page views stay in the administrator's log."""
    a, _ = get_assessment(db, principal, assessment_id)
    ids = [a.id, *db.scalars(select(LLMSummary.id).where(LLMSummary.assessment_id == a.id))]
    ids += db.scalars(select(Alert.id).where(Alert.assessment_id == a.id))
    shown = ("assessment.run", "assessment.review", "assessment.report", "ai.summarize", "alert.acknowledge")
    rows = db.execute(
        select(AuditEvent, User.full_name).outerjoin(User, User.id == AuditEvent.user_id)
        .where(AuditEvent.resource_id.in_([str(i) for i in ids]), AuditEvent.action.in_(shown), AuditEvent.outcome == "success")
        .order_by(AuditEvent.created_at.desc()).limit(50)
    )  # fmt: skip
    return [
        {"at": e.created_at, "action": e.action, "actor": name, "decision": e.detail.get("decision")}
        for e, name in rows
    ]


@router.get("/patients/{patient_id}/assessments", response_model=list[AssessmentRow])
def history(patient_id: uuid.UUID, db: Db, principal: Reader):
    patient = repo.get_patient(db, principal, patient_id)
    rows = db.scalars(
        select(Assessment).where(Assessment.patient_id == patient.id)
        .order_by(Assessment.index_time.desc(), Assessment.created_at.desc()).limit(200)
    ).unique()  # fmt: skip
    return [row(a) for a in rows]


@router.post("/assessments/{assessment_id}/review", response_model=AssessmentDetail)
def review(
    assessment_id: uuid.UUID, body: ReviewIn, db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.ASSESSMENTS_REVIEW))],
):  # fmt: skip
    a, patient = get_assessment(db, principal, assessment_id)
    if body.decision != "agreed" and not body.note:
        raise AppError(422, "note_required", "Add a note explaining this decision")
    a.review_status, a.review_note = body.decision, body.note
    a.reviewed_by_id, a.reviewed_at = principal.user.id, utcnow()
    for alert in db.scalars(
        select(Alert).where(Alert.assessment_id == a.id, Alert.acknowledged_at.is_(None))
    ):
        alert.acknowledged_at, alert.acknowledged_by_id = utcnow(), principal.user.id
    audit.record(
        db,
        principal.user.id,
        "assessment.review",
        "assessment",
        a.id,
        patient_id=patient.id,
        decision=body.decision,
    )
    db.commit()
    db.refresh(a)
    return detail(db, a, patient)


@router.get("/assessments/{assessment_id}/report")
def report(assessment_id: uuid.UUID, db: Db, principal: Reader):
    a, patient = get_assessment(db, principal, assessment_id)
    summary = latest_summary(db, a.id)
    pdf = assessment_pdf(a, patient, summary if summary and summary.status == "ready" else None)
    audit.record(db, principal.user.id, "assessment.report", "assessment", a.id, patient_id=patient.id)
    db.commit()
    return Response(
        pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="assessment-{patient.mrn}-{a.index_time:%Y%m%d}.pdf"'
        },
    )
