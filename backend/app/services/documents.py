import logging
import uuid
from datetime import UTC, date, datetime, time

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.ai import extraction, prompts
from app.ai.grounding import NUMBER
from app.ai.lexicon import DIAGNOSES
from app.ai.providers import ProviderError, select_provider
from app.ai.schemas import ExtractionDraft
from app.core.config import get_settings
from app.core.errors import AppError
from app.ml.features import LABS, VITALS
from app.models import (
    Allergy,
    ClinicalDocument,
    Diagnosis,
    DocumentChunk,
    Encounter,
    ExtractedEntity,
    LabResult,
    Medication,
    Observation,
    utcnow,
)
from app.rag.embeddings import active_name, embed
from app.rag.guard import neutralize, suspicious
from app.rag.text import chunk, extract_text

log = logging.getLogger(__name__)
MAX_TEXT = 500_000


def process(db: Session, document_id: uuid.UUID) -> None:
    """Extract text, entities, chunks and embeddings. Safe to run again on the same document."""
    doc = db.get(ClinicalDocument, document_id, with_for_update=True)
    if not doc:
        return
    try:
        if doc.text is None:
            path = get_settings().upload_dir / (doc.storage_key or "")
            doc.text = extract_text(path.read_bytes(), doc.content_type)
        if not doc.text.strip():
            raise AppError(422, "no_text", "No readable text was found. Scanned documents need OCR first.")
        if len(doc.text) > MAX_TEXT:
            raise AppError(422, "too_long", "The document contains too much text to process")
        index(db, [doc])
        doc.status, doc.error = "ready", None
        db.commit()
    except Exception as exc:
        db.rollback()
        doc = db.get(ClinicalDocument, document_id)
        doc.status = "failed"
        doc.error = exc.message if isinstance(exc, AppError) else "The document could not be processed"
        db.commit()
        log.warning("document processing failed", extra={"error_type": type(exc).__name__})


def index(db: Session, docs: list[ClinicalDocument]) -> None:
    """Chunks, embeds and extracts for several documents, embedding everything in one batch."""
    ids = [d.id for d in docs]
    db.execute(delete(DocumentChunk).where(DocumentChunk.document_id.in_(ids)))
    db.execute(
        delete(ExtractedEntity).where(
            ExtractedEntity.document_id.in_(ids), ExtractedEntity.review_status == "pending"
        )
    )
    rows = []
    for doc in docs:
        pieces = chunk(doc.text)
        flagged = [suspicious(p.text) for p in pieces]
        doc.injection_flags = sum(flagged)
        rows += [(doc, p, f) for p, f in zip(pieces, flagged, strict=True)]
        reviewed = {
            (e.kind, e.start_char)
            for e in db.scalars(select(ExtractedEntity).where(ExtractedEntity.document_id == doc.id))
        }
        db.add_all(_row(doc, e) for e in extraction.extract(doc.text) if (e.kind, e.start) not in reviewed)
    vectors = embed([neutralize(p.text) if f else p.text for _, p, f in rows])
    name = active_name()
    db.add_all(
        DocumentChunk(
            document_id=d.id, patient_id=d.patient_id, ordinal=p.ordinal, section=p.section, start_char=p.start,
            end_char=p.end, text=p.text, flagged=f, embedding_model=name, embedding=v.tobytes(),
        )
        for (d, p, f), v in zip(rows, vectors, strict=True)
    )  # fmt: skip


def _row(doc: ClinicalDocument, e: extraction.Entity, method: str = "rules") -> ExtractedEntity:
    return ExtractedEntity(
        document_id=doc.id, patient_id=doc.patient_id, kind=e.kind, text=e.text[:300], normalized=e.normalized,
        code=e.code, code_system=e.code_system, value=e.value, unit=e.unit, qualifier=e.qualifier, negated=e.negated,
        start_char=e.start, end_char=e.end, section=e.section, method=method,
    )  # fmt: skip


def extract_with_llm(db: Session, doc: ClinicalDocument) -> tuple[int, str]:
    """Adds terms the rules missed. Only quotes found verbatim in the document are kept."""
    provider, reason = select_provider()
    if not provider:
        return 0, f"{reason} Rule-based extraction results are unchanged."
    text = doc.text[:12_000]
    try:
        draft = provider.generate(
            prompts.EXTRACT, f"<evidence>\n{neutralize(text)}\n</evidence>", ExtractionDraft
        )
    except ProviderError as exc:
        return 0, f"{exc}. Rule-based extraction results are unchanged."
    existing = list(db.scalars(select(ExtractedEntity).where(ExtractedEntity.document_id == doc.id)))
    spans = [(e.start_char, e.end_char) for e in existing]
    marks = extraction.sections(doc.text)
    added = 0
    for item in draft.entities:
        start = text.find(item.quote)
        end = start + len(item.quote)
        if start < 0 or suspicious(item.quote) or any(s < end and start < e for s, e in spans):
            continue
        known = DIAGNOSES.get(item.quote.lower()) if item.kind == "diagnosis" else None
        entity = extraction.Entity(
            item.kind, item.quote, start, end, normalized=known[0] if known else item.quote,
            code=known[1] if known else None, code_system="ICD-10-CM" if known else None, negated=item.negated,
            section=extraction.section_at(marks, start),
        )  # fmt: skip
        db.add(_row(doc, entity, "llm"))
        spans.append((start, end))
        added += 1
    suffix = " Only the first 12,000 characters were read." if len(doc.text) > len(text) else ""
    return (
        added,
        f"{provider.name} suggested {added} additional term(s), each found verbatim in the document.{suffix}",
    )


def review_entity(
    db: Session, entity: ExtractedEntity, doc: ClinicalDocument, accept: bool, user_id: uuid.UUID
) -> str:
    """Accepting copies the entity into the structured record, linked to its source document."""
    if entity.review_status != "pending":
        raise AppError(409, "already_reviewed", "This item has already been reviewed")
    entity.review_status = "accepted" if accept else "rejected"
    entity.reviewed_by_id = user_id
    if not accept:
        return "Marked as incorrect"
    if entity.negated or entity.kind in ("symptom", "procedure", "date"):
        return "Confirmed. This type of finding stays with the document."
    if entity.qualifier in ("uncertain", "family history"):
        return "Confirmed, but not added to the record because it is uncertain or about a relative."
    when = doc.document_date or utcnow()
    link = {"patient_id": doc.patient_id, "source_document_id": doc.id}
    if entity.kind == "diagnosis":
        exists = db.scalar(
            select(Diagnosis.id).where(
                Diagnosis.patient_id == doc.patient_id,
                Diagnosis.name == entity.normalized,
                Diagnosis.status == "active",
            )
        )
        if exists:
            return "Confirmed. This diagnosis is already in the record."
        db.add(Diagnosis(**link, code=entity.code, name=entity.normalized, recorded_on=when.date()))
    elif entity.kind == "medication":
        exists = db.scalar(
            select(Medication.id).where(
                Medication.patient_id == doc.patient_id,
                Medication.name.ilike(entity.normalized),
                Medication.stopped_on.is_(None),
            )
        )
        if exists:
            return "Confirmed. This medication is already on the current list."
        parts = (entity.qualifier or "").split(" | ")
        dose = next((p for p in parts if NUMBER.search(p) and not p.lower().startswith("every")), None)
        db.add(
            Medication(
                **link,
                name=entity.normalized,
                dose=dose,
                frequency=", ".join(p for p in parts if p and p != dose) or None,
                started_on=when.date(),
            )
        )
    elif entity.kind == "allergy":
        exists = db.scalar(
            select(Allergy.id).where(
                Allergy.patient_id == doc.patient_id, Allergy.substance.ilike(entity.normalized)
            )
        )
        if exists:
            return "Confirmed. This allergy is already in the record."
        db.add(
            Allergy(
                **link,
                substance=entity.normalized.capitalize(),
                reaction=entity.qualifier,
                recorded_on=when.date(),
            )
        )
    else:
        if entity.unit is None:
            return "Confirmed, but not added to the record because the document does not state the unit."
        if not doc.document_date:
            return "Confirmed, but not added to the record because the document has no date."
        encounter = db.scalar(
            select(Encounter.id).where(Encounter.patient_id == doc.patient_id, Encounter.admitted_at <= when)
            .order_by(Encounter.admitted_at.desc()).limit(1)
        )  # fmt: skip
        link |= {"encounter_id": encounter, "observed_at": when}
        if entity.kind == "vital":
            readings = [(entity.normalized, entity.value)]
            if entity.normalized == "systolic_bp" and entity.qualifier:
                readings.append(("diastolic_bp", float(entity.qualifier.split()[-1])))
            db.add_all(Observation(**link, code=c, value=v, unit=VITALS[c].unit) for c, v in readings)
        else:
            spec = LABS[entity.normalized]
            db.add(
                LabResult(
                    **link,
                    code=entity.normalized,
                    value=entity.value,
                    unit=spec.unit,
                    ref_low=spec.low,
                    ref_high=spec.high,
                )
            )
    entity.promoted = True
    return "Added to the patient record"


def as_datetime(value: date | datetime | None) -> datetime | None:
    if value is None or isinstance(value, datetime):
        return value if value is None or value.tzinfo else value.replace(tzinfo=UTC)
    return datetime.combine(value, time(12), UTC)
