import time
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy import select

from app.ai import service
from app.ai.providers import select_provider
from app.ai.schemas import ClinicalSummary
from app.api.assessments import get_assessment
from app.api.records import get_document
from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import ExtractedEntity, LLMSummary
from app.repositories import patients as repo
from app.schemas.api import AskIn, ExtractIn, ExtractOut, SummarizeIn, SummaryOut
from app.security.deps import Db, Principal, require
from app.security.permissions import Perm
from app.security.ratelimit import enforce
from app.services import audit, summaries
from app.services.documents import extract_with_llm
from app.worker import enqueue, generate_summary

router = APIRouter(prefix="/ai", tags=["AI"])


def ai_user(principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.AI_USE))]) -> Principal:
    enforce("ai", str(principal.user.id), get_settings().ai_rate_limit)
    return principal


AiUser = Annotated[Principal, Depends(ai_user)]


@router.get("/status")
def status(_: Annotated[Principal, Depends(require(Perm.AI_USE))]):
    provider, reason = select_provider()
    return {
        "generative": provider is not None, "provider": provider.name if provider else "offline",
        "model": provider.model if provider else "extractive", "external": bool(provider and provider.external),
        "notice": reason,
    }  # fmt: skip


@router.post("/ask", response_model=SummaryOut)
def ask(body: AskIn, db: Db, principal: AiUser):
    """Returns relevant record excerpts at once. If `status` is `queued`, a language model is writing an answer that
    will replace them: poll GET /ai/summaries/{id}."""
    patient = repo.get_patient(db, principal, body.patient_id)
    started = time.monotonic()
    quick = service.answer(db, patient, body.question, generate=False)
    pending = (quick.generation.notice or "").startswith(service.PREPARING)
    row = LLMSummary(
        patient_id=patient.id, created_by_id=principal.user.id, task="answer", question=body.question,
        status="queued" if pending else "ready", config={"retrieval_ms": round((time.monotonic()-started)*1000)},
    )  # fmt: skip
    db.add(row)
    db.flush()
    summaries.store(db, row, quick, quick.generation, quick.supporting_evidence)
    audit.record(db, principal.user.id, "ai.ask", "llm_summary", row.id, patient_id=patient.id)
    db.commit()
    if pending:
        try:
            enqueue(generate_summary, row.id)
        except AppError as exc:  # the excerpts are still useful without the written answer
            row.status, row.error = "failed", exc.message
            db.commit()
    db.refresh(row)
    return row


@router.post("/summarize", response_model=SummaryOut, status_code=202)
def summarize(body: SummarizeIn, db: Db, principal: AiUser):
    """Queues a summary. Local models can take a minute or more, so poll GET /ai/summaries/{id}."""
    patient = repo.get_patient(db, principal, body.patient_id)
    if body.assessment_id and get_assessment(db, principal, body.assessment_id)[0].patient_id != patient.id:
        raise AppError(422, "mismatch", "The assessment belongs to a different patient")
    row = LLMSummary(
        patient_id=patient.id,
        assessment_id=body.assessment_id,
        created_by_id=principal.user.id,
        task="summary",
    )
    db.add(row)
    db.flush()
    audit.record(db, principal.user.id, "ai.summarize", "llm_summary", row.id, patient_id=patient.id)
    db.commit()
    try:
        enqueue(generate_summary, row.id)
    except AppError as exc:
        row.status, row.error = "failed", exc.message
        db.commit()
        raise
    db.refresh(row)
    return row


@router.get("/summaries/{summary_id}", response_model=SummaryOut)
def get_summary(
    summary_id: uuid.UUID,
    db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.AI_USE))],
):
    row = db.get(LLMSummary, summary_id)
    if not row:
        raise not_found("Summary")
    repo.get_patient(db, principal, row.patient_id)
    return row


@router.post("/summaries/{summary_id}/cancel", response_model=SummaryOut)
def cancel(
    summary_id: uuid.UUID,
    db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.AI_USE))],
):
    row = db.get(LLMSummary, summary_id, with_for_update=True)
    if not row or row.created_by_id != principal.user.id:
        raise not_found("Summary")
    repo.get_patient(db, principal, row.patient_id)
    if row.status in ("queued", "running"):
        row.status, row.error = "failed", "Generation cancelled."
        audit.record(db, principal.user.id, "ai.cancel", "llm_summary", row.id, patient_id=row.patient_id)
        db.commit()
    return row


@router.get("/history", response_model=list[SummaryOut])
def ask_history(
    patient_id: uuid.UUID, db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.AI_USE))],
):  # fmt: skip
    """The caller's own latest questions about one patient, oldest first."""
    patient = repo.get_patient(db, principal, patient_id)
    rows = db.scalars(
        select(LLMSummary)
        .where(
            LLMSummary.patient_id == patient.id, LLMSummary.created_by_id == principal.user.id,
            LLMSummary.task == "answer", LLMSummary.output.is_not(None),
        )
        .order_by(LLMSummary.created_at.desc()).limit(20)
    ).all()  # fmt: skip
    return rows[::-1]


@router.post("/clinical-insights", response_model=ClinicalSummary)
def clinical_insights(body: SummarizeIn, db: Db, principal: AiUser):
    """The same grounded summary, generated while the caller waits."""
    patient = repo.get_patient(db, principal, body.patient_id)
    result = service.summarize(db, patient)
    audit.record(
        db,
        principal.user.id,
        "ai.summarize",
        "patient",
        patient.id,
        patient_id=patient.id,
        provider=result.generation.provider,
    )
    db.commit()
    return result


@router.post("/extract", response_model=ExtractOut)
def extract(body: ExtractIn, db: Db, principal: AiUser):
    doc = get_document(db, principal, body.document_id)
    if doc.status != "ready":
        raise AppError(409, "not_ready", "The document is still being processed")
    message = "Rule-based extraction results"
    if body.use_llm:
        if not principal.can(Perm.RECORDS_UPLOAD):
            raise AppError(403, "forbidden", "Your role does not allow this action")
        _, message = extract_with_llm(db, doc)
        audit.record(db, principal.user.id, "ai.extract", "document", doc.id, patient_id=doc.patient_id)
        db.commit()
    entities = db.scalars(
        select(ExtractedEntity)
        .where(ExtractedEntity.document_id == doc.id)
        .order_by(ExtractedEntity.start_char)
    ).all()
    return {"entities": entities, "message": message}
