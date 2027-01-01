import csv
import io
import uuid
from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.core.errors import AppError, not_found
from app.ml import registry
from app.models import (
    Alert,
    Assessment,
    AuditEvent,
    ModelVersion,
    Patient,
    Role,
    TrainingJob,
    User,
    UserSession,
    utcnow,
)
from app.repositories import patients as repo
from app.repositories.patients import visible_to
from app.schemas.api import AuditOut, JobOut, ModelOut, Page, TrainIn, UserIn, UserRow, UserUpdate
from app.security.deps import Db, Principal, require
from app.security.passwords import hash_password
from app.security.permissions import Perm
from app.services import analytics, audit
from app.worker import enqueue, train_model

router = APIRouter()
Admission = Literal["inpatient", "outpatient", "discharged"]
Period = Annotated[int | None, Query(ge=1, le=365)]
Analyst = Annotated[Principal, Depends(require(Perm.ANALYTICS_READ))]
ModelReader = Annotated[Principal, Depends(require(Perm.MODELS_READ))]
Trainer = Annotated[Principal, Depends(require(Perm.MODELS_TRAIN))]
Reader = Annotated[Principal, Depends(require(Perm.PATIENTS_READ))]
UserAdmin = Annotated[Principal, Depends(require(Perm.USERS_MANAGE))]


@router.get("/analytics/dashboard", tags=["Analytics"])
def dashboard(db: Db, principal: Annotated[Principal, Depends(require())]):
    if not (principal.can(Perm.ANALYTICS_READ) or principal.can(Perm.PATIENTS_READ)):
        raise AppError(403, "forbidden", "Your role does not allow this action")
    return analytics.dashboard(db, principal)


@router.get("/analytics/risk-distribution", tags=["Analytics"])
def risk_distribution(db: Db, principal: Analyst):
    return analytics.risk_distribution(db, principal)


@router.get("/analytics/risk-trend", tags=["Analytics"])
def risk_trend(
    db: Db,
    principal: Analyst,
    days: Annotated[int, Query(ge=1, le=365)] = 30,
    status: Admission | None = None,
):
    return analytics.risk_trend(db, principal, days, status)


@router.get("/analytics/population", tags=["Analytics"])
def population(
    db: Db,
    principal: Analyst,
    days: Period = None,
    status: Admission | None = None,
    assessed_only: bool = False,
):
    """Opt into the same assessment period for all breakdowns. Legacy clients only limit reviews."""
    return analytics.population(db, principal, days, status, assessed_only)


@router.get("/analytics/model-performance", tags=["Analytics"])
def model_performance(db: Db, _: Analyst):
    return _metrics(registry.active_model(db))


@router.get("/analytics/assessments.csv", tags=["Analytics"])
def export_assessments(
    db: Db,
    principal: Annotated[Principal, Depends(require(Perm.ANALYTICS_READ, Perm.PATIENTS_READ))],
    days: Period = None,
    status: Admission | None = None,
):
    conditions = [visible_to(principal)]
    if days:
        conditions.append(Assessment.index_time >= utcnow() - timedelta(days=days))
    if status:
        conditions.append(Patient.admission_status == status)
    rows = db.execute(
        select(Assessment, Patient.mrn).join(Patient, Patient.id == Assessment.patient_id).where(*conditions)
        .order_by(Assessment.index_time.desc()).limit(10_000)
    ).unique()  # fmt: skip
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "mrn",
            "data_as_of_utc",
            "run_at_utc",
            "origin",
            "probability",
            "category",
            "news2",
            "completeness",
            "review_priority",
            "review_status",
            "model_version",
        ]
    )
    for a, mrn in rows:
        p = a.prediction
        writer.writerow(
            [
                mrn,
                a.index_time.isoformat(),
                a.created_at.isoformat(),
                a.origin,
                round(p.probability, 4),
                p.category,
                a.news2["total"] if a.news2 else "",
                round(a.data_completeness, 3),
                a.review_priority,
                a.review_status,
                p.model_version.version,
            ]
        )
    audit.record(db, principal.user.id, "analytics.export", "assessment")
    db.commit()
    return Response(
        buffer.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="assessments-synthetic.csv"'},
    )


@router.get("/alerts", tags=["Alerts"])
def alerts(db: Db, principal: Reader):
    return analytics.alerts(db, principal)


@router.post("/alerts/{alert_id}/acknowledge", status_code=204, tags=["Alerts"])
def acknowledge(alert_id: uuid.UUID, db: Db, principal: Reader):
    alert = db.get(Alert, alert_id)
    if not alert:
        raise not_found("Alert")
    repo.get_patient(db, principal, alert.patient_id)
    if not alert.acknowledged_at:
        alert.acknowledged_at, alert.acknowledged_by_id = utcnow(), principal.user.id
        audit.record(
            db, principal.user.id, "alert.acknowledge", "alert", alert.id, patient_id=alert.patient_id
        )
        db.commit()


def _metrics(m: ModelVersion) -> dict:
    return {
        "id": m.id, "version": m.version, "algorithm": m.algorithm, "outcome": m.outcome, "is_active": m.is_active,
        "created_at": m.created_at, "thresholds": m.thresholds, "training_data": m.training_data, "metrics": m.metrics,
    }  # fmt: skip


@router.get("/models", response_model=list[ModelOut], tags=["Model management"])
def models(db: Db, _: ModelReader):
    return [
        {
            "id": m.id, "version": m.version, "algorithm": m.algorithm, "outcome": m.outcome, "thresholds": m.thresholds,
            "is_active": m.is_active, "created_at": m.created_at, "roc_auc": m.metrics["roc_auc"], "pr_auc": m.metrics["pr_auc"],
        }
        for m in db.scalars(select(ModelVersion).order_by(ModelVersion.created_at.desc()))
    ]  # fmt: skip


@router.get("/models/{model_id}/metrics", tags=["Model management"])
def model_metrics(model_id: uuid.UUID, db: Db, _: ModelReader):
    model = db.get(ModelVersion, model_id)
    if not model:
        raise not_found("Model")
    return _metrics(model)


@router.post("/models/train", response_model=JobOut, status_code=202, tags=["Model management"])
def start_training(body: TrainIn, db: Db, principal: Trainer):
    if db.scalar(select(TrainingJob.id).where(TrainingJob.status.in_(["queued", "running"])).limit(1)):
        raise AppError(409, "training_in_progress", "A training run is already in progress")
    job = TrainingJob(requested_by_id=principal.user.id, n_patients=body.n_patients)
    db.add(job)
    db.flush()
    audit.record(db, principal.user.id, "model.train", "training_job", job.id)
    db.commit()
    try:
        enqueue(train_model, job.id)
    except AppError as exc:
        job.status, job.error, job.finished_at = "failed", exc.message, utcnow()
        db.commit()
        raise
    db.refresh(job)
    return job


@router.get("/models/jobs/latest", response_model=JobOut | None, tags=["Model management"])
def latest_job(db: Db, _: ModelReader):
    return db.scalar(select(TrainingJob).order_by(TrainingJob.created_at.desc()).limit(1))


@router.post("/models/{model_id}/activate", status_code=204, tags=["Model management"])
def activate(model_id: uuid.UUID, db: Db, principal: Trainer):
    model = db.get(ModelVersion, model_id)
    if not model:
        raise not_found("Model")
    registry.load(model)  # refuse to activate a model whose file is missing or altered
    db.execute(update(ModelVersion).where(ModelVersion.is_active).values(is_active=False))
    db.flush()
    model.is_active = True
    audit.record(db, principal.user.id, "model.activate", "model_version", model.id, version=model.version)
    db.commit()


def _user_row(u: User, last_sign_in: datetime | None = None) -> dict:
    return {
        "id": u.id,
        "email": u.email,
        "username": u.username,
        "created_at": u.created_at,
        "last_sign_in_at": last_sign_in,
        "full_name": u.full_name,
        "title": u.title,
        "role": u.role.name,
        "is_active": u.is_active,
    }


@router.get("/users", response_model=list[UserRow], tags=["Administration"])
def users(db: Db, _: UserAdmin):
    seen = dict(
        db.execute(
            select(UserSession.user_id, func.max(UserSession.created_at)).group_by(UserSession.user_id)
        ).all()
    )
    return [_user_row(u, seen.get(u.id)) for u in db.scalars(select(User).order_by(User.full_name))]


@router.post("/users", response_model=UserRow, status_code=201, tags=["Administration"])
def create_user(body: UserIn, db: Db, principal: UserAdmin):
    user = User(
        email=body.email.lower(), username=body.username, full_name=body.full_name, title=body.title,
        password_hash=hash_password(body.password), role=db.scalar(select(Role).where(Role.name == body.role)),
    )  # fmt: skip
    try:
        with db.begin_nested():
            db.add(user)
    except IntegrityError as exc:
        raise AppError(409, "duplicate_user", "This email address or username is already in use") from exc
    audit.record(db, principal.user.id, "user.create", "user", user.id, role=body.role)
    db.commit()
    return _user_row(user)


@router.patch("/users/{user_id}", response_model=UserRow, tags=["Administration"])
def update_user(user_id: uuid.UUID, body: UserUpdate, db: Db, principal: UserAdmin):
    user = db.get(User, user_id)
    if not user:
        raise not_found("User")
    if user.id == principal.user.id:
        raise AppError(409, "self_change", "You cannot change your own role or access")
    if body.role:
        user.role = db.scalar(select(Role).where(Role.name == body.role))
    if body.is_active is not None:
        user.is_active = body.is_active
        if not body.is_active:
            db.execute(
                update(UserSession)
                .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
                .values(revoked_at=utcnow())
            )
    audit.record(db, principal.user.id, "user.update", "user", user.id, **body.model_dump(exclude_none=True))
    db.commit()
    last = db.scalar(select(func.max(UserSession.created_at)).where(UserSession.user_id == user.id))
    return _user_row(user, last)


AuditReader = Annotated[Principal, Depends(require(Perm.AUDIT_READ))]


@router.get("/audit/filters", tags=["Administration"])
def audit_filters(db: Db, _: AuditReader):
    """The actions and people that appear in the log, for its filters."""
    people = (
        select(User.id, User.full_name)
        .where(User.id.in_(select(AuditEvent.user_id)))
        .order_by(User.full_name)
    )
    return {
        "actions": db.scalars(select(AuditEvent.action).distinct().order_by(AuditEvent.action)).all(),
        "actors": [{"id": i, "name": n} for i, n in db.execute(people)],
    }


@router.get("/audit", response_model=Page[AuditOut], tags=["Administration"])
def audit_log(
    db: Db,
    _: AuditReader,
    action: Annotated[str | None, Query(max_length=64)] = None,
    user_id: uuid.UUID | None = None,
    outcome: Literal["success", "denied", "failed"] | None = None,
    days: Annotated[int | None, Query(ge=1, le=365)] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    size: Annotated[int, Query(ge=1, le=100)] = 50,
):
    where = [
        condition
        for value, condition in (
            (action, AuditEvent.action == action), (user_id, AuditEvent.user_id == user_id),
            (outcome, AuditEvent.outcome == outcome), (days, AuditEvent.created_at >= utcnow() - timedelta(days=days or 0)),
        )
        if value
    ]  # fmt: skip
    rows = db.execute(
        select(AuditEvent, User.full_name, Patient.mrn).outerjoin(User, User.id == AuditEvent.user_id)
        .outerjoin(Patient, Patient.id == AuditEvent.patient_id).where(*where)
        .order_by(AuditEvent.created_at.desc(), AuditEvent.id).limit(size).offset((page - 1) * size)
    )  # fmt: skip
    fields = ("id", "created_at", "action", "resource_type", "resource_id", "outcome", "request_id", "detail")
    items = [
        {**{f: getattr(e, f) for f in fields}, "actor": name, "patient_mrn": mrn} for e, name, mrn in rows
    ]
    return {
        "items": items,
        "total": db.scalar(select(func.count()).select_from(AuditEvent).where(*where)),
        "page": page,
        "size": size,
    }
