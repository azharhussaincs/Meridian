import uuid
from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Form, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, not_found
from app.models import ClinicalDocument, Encounter, ExtractedEntity, utcnow
from app.repositories import patients as repo
from app.schemas.api import DocumentDetail, DocumentOut, EntityReviewIn, EntityReviewOut
from app.security.deps import Db, Principal, require
from app.security.permissions import Perm
from app.security.uploads import clean_filename, store_upload, validate_upload
from app.services import audit
from app.services.documents import as_datetime, review_entity
from app.worker import enqueue, process_document

router = APIRouter(tags=["Medical records"])
Reader = Annotated[Principal, Depends(require(Perm.PATIENTS_READ))]
Uploader = Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.RECORDS_UPLOAD))]


def get_document(db: Session, principal: Principal, document_id: uuid.UUID) -> ClinicalDocument:
    doc = db.get(ClinicalDocument, document_id)
    if not doc:
        raise not_found("Document")
    try:
        repo.get_patient(db, principal, doc.patient_id)
    except AppError as exc:
        raise not_found("Document") from exc
    return doc


@router.post("/records/upload", response_model=DocumentOut, status_code=202)
async def upload(
    file: UploadFile, db: Db, principal: Uploader,
    patient_id: Annotated[uuid.UUID, Form()],
    kind: Annotated[Literal["clinical_note", "discharge_summary", "lab_report", "referral", "other"], Form()] = "clinical_note",
    document_date: Annotated[datetime | date | None, Form()] = None,
):  # fmt: skip
    data = await file.read(get_settings().max_upload_mb * 1024 * 1024 + 1)
    from fastapi.concurrency import run_in_threadpool

    return await run_in_threadpool(
        _save, db, principal, patient_id, kind, as_datetime(document_date), file.filename, data
    )


def _save(
    db: Session,
    principal: Principal,
    patient_id,
    kind,
    when: datetime | None,
    raw_name: str | None,
    data: bytes,
):
    patient = repo.get_patient(db, principal, patient_id)
    if when and when > utcnow() + timedelta(hours=14):
        raise AppError(422, "future_date", "The document date cannot be in the future")
    if when:
        when = min(when, utcnow())
    name = clean_filename(raw_name)
    content_type = validate_upload(name, data)
    key, digest = store_upload(data)
    duplicate = db.scalar(
        select(ClinicalDocument.id).where(
            ClinicalDocument.patient_id == patient.id, ClinicalDocument.sha256 == digest, ClinicalDocument.status != "failed"
        ).limit(1)
    )  # fmt: skip
    if duplicate:
        (get_settings().upload_dir / key).unlink(missing_ok=True)
        raise AppError(409, "duplicate", "This file has already been uploaded for this patient")
    encounter = db.scalar(
        select(Encounter.id).where(Encounter.patient_id == patient.id, Encounter.admitted_at <= (when or utcnow()))
        .order_by(Encounter.admitted_at.desc()).limit(1)
    )  # fmt: skip
    doc = ClinicalDocument(
        patient_id=patient.id, encounter_id=encounter, title=name.rsplit(".", 1)[0], kind=kind, document_date=when,
        filename=name, content_type=content_type, storage_key=key, sha256=digest, uploaded_by_id=principal.user.id,
        status="processing",
    )  # fmt: skip
    db.add(doc)
    db.flush()
    audit.record(
        db,
        principal.user.id,
        "document.upload",
        "document",
        doc.id,
        patient_id=patient.id,
        content_type=content_type,
    )
    db.commit()
    try:
        enqueue(process_document, doc.id)
    except AppError as exc:
        doc.status, doc.error = "failed", exc.message
        db.commit()
        raise
    db.refresh(doc)
    return doc


@router.get("/records/{document_id}", response_model=DocumentDetail)
def get_record(document_id: uuid.UUID, db: Db, principal: Reader):
    doc = get_document(db, principal, document_id)
    entities = db.scalars(
        select(ExtractedEntity)
        .where(ExtractedEntity.document_id == doc.id)
        .order_by(ExtractedEntity.start_char)
    ).all()
    audit.record(db, principal.user.id, "document.view", "document", doc.id, patient_id=doc.patient_id)
    db.commit()
    return DocumentDetail(**DocumentOut.model_validate(doc).model_dump(), text=doc.text, entities=entities)


@router.get("/records/{document_id}/file")
def download(document_id: uuid.UUID, db: Db, principal: Reader):
    doc = get_document(db, principal, document_id)
    if not doc.storage_key:
        raise not_found("Original file")
    path = get_settings().upload_dir / doc.storage_key
    if not path.is_file():
        raise not_found("Original file")
    audit.record(db, principal.user.id, "document.download", "document", doc.id, patient_id=doc.patient_id)
    db.commit()
    return Response(
        path.read_bytes(),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{doc.filename}"'},
    )


@router.get("/patients/{patient_id}/records", response_model=list[DocumentOut])
def patient_records(patient_id: uuid.UUID, db: Db, principal: Reader):
    patient = repo.get_patient(db, principal, patient_id)
    return db.scalars(
        select(ClinicalDocument).where(ClinicalDocument.patient_id == patient.id)
        .order_by(ClinicalDocument.document_date.desc().nulls_last(), ClinicalDocument.created_at.desc())
    ).all()  # fmt: skip


@router.post("/records/{document_id}/entities/{entity_id}/review", response_model=EntityReviewOut)
def review(
    document_id: uuid.UUID, entity_id: uuid.UUID, body: EntityReviewIn, db: Db,
    principal: Annotated[Principal, Depends(require(Perm.PATIENTS_READ, Perm.PATIENTS_WRITE))],
):  # fmt: skip
    doc = get_document(db, principal, document_id)
    entity = db.get(ExtractedEntity, entity_id, with_for_update=True)
    if not entity or entity.document_id != doc.id:
        raise not_found("Extracted item")
    message = review_entity(db, entity, doc, body.accept, principal.user.id)
    audit.record(
        db,
        principal.user.id,
        "entity.review",
        "entity",
        entity.id,
        patient_id=doc.patient_id,
        accepted=body.accept,
        promoted=entity.promoted,
    )
    db.commit()
    return {"entity": entity, "message": message}
