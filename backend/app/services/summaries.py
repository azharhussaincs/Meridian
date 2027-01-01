from datetime import datetime
from uuid import UUID

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.ai import prompts, service
from app.ai.schemas import EvidenceItem, GenerationInfo
from app.models import Assessment, EvidenceReference, LLMSummary, Patient
from app.rag.embeddings import active_name


def store(db: Session, row: LLMSummary, output, info: GenerationInfo, evidence: list[EvidenceItem]) -> None:
    row.output = output.model_dump(mode="json")
    row.provider, row.model = info.provider, info.model
    row.config = {
        **(row.config or {}),
        "prompt_version": prompts.PROMPT_VERSION, "mode": info.mode, "embedding_model": (row.config or {}).get("embedding_model") or active_name(),
        "withheld_statements": info.withheld_statements,
    }  # fmt: skip
    # Persist the cited snapshot independently of the LLM. Never derive a score from its prose.
    if row.task == "answer":
        ref = next((e for e in evidence if e.source_type == "prediction" and e.source_ids), None)
        if ref:
            a = db.get(Assessment, UUID(str(ref.source_ids[0])))
            if a and a.patient_id == row.patient_id:
                row.config = {
                    **row.config,
                    "prediction": {
                        "id": str(a.id),
                        "index_time": a.index_time.isoformat(),
                        "probability": a.prediction.probability,
                        "category": a.prediction.category,
                    },
                }
    db.execute(delete(EvidenceReference).where(EvidenceReference.llm_summary_id == row.id))
    db.add_all(
        EvidenceReference(
            llm_summary_id=row.id, label=e.label, source_type=e.source_type, source_ids=e.source_ids,
            document_id=e.document_id, start_char=e.start_char, end_char=e.end_char, title=e.title[:240],
            excerpt=e.excerpt, score=e.score,
            recorded_at=datetime.fromisoformat(e.recorded_at) if e.recorded_at else None,
        )
        for e in evidence
    )  # fmt: skip


def generate(db: Session, row: LLMSummary, patient: Patient) -> None:
    if row.task == "answer":
        evidence = (row.output or {}).get("supporting_evidence")
        snapshot = [EvidenceItem.model_validate(e) for e in evidence] if evidence else None
        result = service.answer(db, patient, row.question or "", snapshot=snapshot)
        store(db, row, result, result.generation, result.supporting_evidence)
        return
    assessment = db.get(Assessment, row.assessment_id) if row.assessment_id else None
    summary = service.summarize(db, patient, assessment)
    store(db, row, summary, summary.generation, summary.supporting_evidence)
