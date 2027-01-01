"""Grounded generation: retrieve, generate, check, and fall back openly when something fails."""

import logging
import re
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai import prompts
from app.ai.grounding import filter_statements, safe_notes
from app.ai.providers import ProviderError, select_provider
from app.ai.schemas import (
    AnswerDraft,
    ClinicalSummary,
    EvidenceItem,
    GenerationInfo,
    GroundedAnswer,
    Statement,
    SummaryDraft,
)
from app.ml.features import LABELS, UNITS, build_features, display
from app.models import Assessment, ClinicalDocument, ExtractedEntity, Patient, utcnow
from app.rag import facts as facts_module
from app.rag.facts import Passage
from app.rag.retrieval import load_chunks, retrieve, topics_of
from app.repositories import patients as repo

log = logging.getLogger(__name__)
EXTRACTIVE = "extractive"
PREPARING = "A written answer is being prepared."
EXTRACTIVE_NOTE = "Showing relevant record excerpts instead of written analysis."


@dataclass
class Context:
    chart: dict[str, list]
    facts: list[Passage]
    missing: list[str]
    discrepancies: list[Passage]
    assessment: Assessment | None


def gather(db: Session, patient: Patient, assessment: Assessment | None = None) -> Context:
    chart = repo.chart(db, patient.id)
    as_of = repo.latest_data_time(db, patient.id)
    missing_features = build_features(repo.record_view(db, patient, as_of), as_of).missing if as_of else []
    documents = {
        str(i): t
        for i, t in db.execute(
            select(ClinicalDocument.id, ClinicalDocument.title).where(
                ClinicalDocument.patient_id == patient.id
            )
        )
    }
    entities = list(
        db.scalars(
            select(ExtractedEntity).where(
                ExtractedEntity.patient_id == patient.id, ExtractedEntity.review_status != "rejected"
            )
        )
    )
    found = facts_module.discrepancies(chart, entities, documents)
    items = facts_module.from_chart(chart) + found
    abnormal = [c for _, c in facts_module.notable(chart)]
    for p in items:
        if code := next((c for c in abnormal if c in p.topics), None):
            p.boost = 0.03 * (1 - abnormal.index(code) / len(abnormal))
    assessment = assessment or db.scalar(
        select(Assessment)
        .where(Assessment.patient_id == patient.id)
        .order_by(Assessment.index_time.desc(), Assessment.created_at.desc())
        .limit(1)
    )
    if assessment:
        items.append(_prediction_passage(assessment))
    return Context(
        chart, items, facts_module.gaps(chart, missing_features, LABELS, as_of, utcnow()), found, assessment
    )


def _prediction_passage(a: Assessment) -> Passage:
    """Names the strongest contributions and their direction. The probability is withheld from the LLM on purpose."""
    parts = []
    for c in [c for c in a.prediction.contributions if c["observed"]][:6]:
        direction = "raised" if c["contribution"] > 0 else "lowered"
        parts.append(
            f"{c['label']} ({display(c['value'], UNITS.get(c['feature']))}) {direction} the estimate"
        )
    return Passage(
        "prediction", "Model contributions, latest assessment",
        "Statistical associations in the prediction model, not causes: " + "; ".join(parts) + ".",
        [str(a.id)], recorded_at=a.index_time, topics=frozenset({"risk"}),
    )  # fmt: skip


def _label(passages: list[Passage]) -> list[EvidenceItem]:
    return [
        EvidenceItem(
            label=f"E{i}", source_type=p.source_type, source_ids=p.source_ids, document_id=p.document_id,
            start_char=p.start_char, end_char=p.end_char, title=p.title, excerpt=p.text,
            recorded_at=p.recorded_at.isoformat() if p.recorded_at else None, score=round(p.score, 4),
        )
        for i, p in enumerate(passages, 1)
    ]  # fmt: skip


def _cited(items: list[EvidenceItem], *groups: list[Statement]) -> list[EvidenceItem]:
    used = {i for g in groups for s in g for i in s.evidence_ids}
    return [i for i in items if i.label in used]


def _is_risk_question(question: str) -> bool:
    return any(w in question.lower() for w in ("risk", "assessment", "prediction", "deteriorat"))


_LIST = re.compile(
    r"\b(which|what|list|show)\b.*\b(medications?|medicines?|drugs?|allerg(y|ies)|diagnos[ei]s)\b", re.I
)
_NOT_LIST = re.compile(r"\b(caus\w*|why|because|should|could|interact\w*|stop\w*|chang\w*|safe)\b", re.I)


_CURRENT_RISK = re.compile(
    r"\b(explain|evidence|supports?|factors?|behind|based on)\b.*\b(risk|assessment|prediction)\b", re.I
)
_OVERVIEW = re.compile(r"\bsummari[sz]e\b.*\bhistory\b|\bchanges? in (the )?(patient's )?condition\b", re.I)
_JUDGEMENT = re.compile(r"\b(will|should|could|would|treat\w*|reduce\w*|prevent\w*|safe)\b", re.I)


def _record_answers(question: str) -> bool:
    """Whether the matching entries, quoted as recorded, answer the question with no judgement needed."""
    if _LIST.search(question):
        return not _NOT_LIST.search(question)
    return bool(_CURRENT_RISK.search(question) or _OVERVIEW.search(question)) and not _JUDGEMENT.search(
        question
    )


def _budget(default: int) -> int:
    """Local models often run on a CPU, where reading the prompt dominates the wait, so they get fewer passages."""
    provider, _ = select_provider()
    return default if provider is None or provider.external else min(default, 6)


def answer(
    db: Session,
    patient: Patient,
    question: str,
    *,
    generate: bool = True,
    snapshot: list[EvidenceItem] | None = None,
) -> GroundedAnswer:
    """With `generate=False`, returns record excerpts at once and never calls a language model."""
    wanted = topics_of(question)
    lowered = question.lower()
    about_gaps = "missing" in lowered or "gap" in lowered
    abnormal_only = bool(
        re.search(r"\babnormal|\bout(side)? (of )?(the )?(reference |normal )?range", lowered)
    )
    # A queued answer must refer to the same assessment and passages seen at submission.
    # Avoid a second cold embedding-model load, search and open read transaction in Celery.
    if snapshot is not None:
        items, related, ctx = snapshot, True, None
    else:
        ctx = gather(db, patient)
        if abnormal_only:
            outside = {c for _, c in facts_module.notable(ctx.chart)}
            ctx.facts = [p for p in ctx.facts if p.source_type not in ("lab", "vital") or p.topics & outside]
            measured = wanted & {"lab", "vital"} or {"lab", "vital"}
            if not any(p.source_type in measured for p in ctx.facts):
                info = GenerationInfo(
                    provider="rules", model="reference-ranges", mode=EXTRACTIVE,
                    notice="Compared the latest result of each test with its reference range. Earlier results were not checked.",
                )  # fmt: skip
                found = [
                    "The latest result of every test asked about is within its reference range, or none is recorded."
                ]
                return GroundedAnswer(
                    patient_id=patient.mrn, question=question, established=False, statements=[],
                    supporting_evidence=[], missing_information=found, generation=info,
                )  # fmt: skip
        if _is_risk_question(question):
            codes = {c for _, c in facts_module.notable(ctx.chart)[:6]}
            for p in ctx.facts:
                if p.topics & codes or "diagnosis" in p.topics:
                    p.topics |= {"risk"}
        limit = _budget(12)
        passages, related = retrieve(db, patient, question, ctx.facts, limit)
        if _is_risk_question(question):
            # What the model itself reported comes first, then the records behind it, then anything else found.
            model = [p for p in ctx.facts if p.source_type == "prediction"]
            extra = [p for p in ctx.facts if "risk" in p.topics and p not in passages]
            ranked = [p for p in passages if "risk" in p.topics] + extra
            ranked += [p for p in passages if "risk" not in p.topics]
            passages = (model + [p for p in ranked if p not in model])[:limit]
            related = True
        items = _label(passages)

    def result(
        ok: bool, statements: list[Statement], missing: list[str], info: GenerationInfo
    ) -> GroundedAnswer:
        sources = _cited(items, statements)
        if _is_risk_question(question):
            sources = [i for i in items if i in sources or i.source_type == "prediction"]
        return GroundedAnswer(
            patient_id=patient.mrn, question=question, established=ok, statements=statements,
            supporting_evidence=sources, missing_information=missing, generation=info,
        )  # fmt: skip

    if ctx and about_gaps:
        info = GenerationInfo(
            provider="rules",
            model="record-completeness",
            mode=EXTRACTIVE,
            notice="Produced by record checks, not a language model.",
        )
        return result(True, [], ctx.missing or ["No gaps found in the information the model uses"], info)
    if ctx and "inconsistency" in wanted and not ctx.discrepancies:
        info = GenerationInfo(
            provider="rules", model="record-consistency", mode=EXTRACTIVE,
            notice="Checked allergies against medications, and allergy statements in documents against the record. "
            "Other kinds of inconsistency were not checked.",
        )  # fmt: skip
        return result(
            False, [], ["The automated checks found no inconsistencies. This does not rule them out."], info
        )
    if not related:
        info = GenerationInfo(provider="retrieval", model="none", mode=EXTRACTIVE)
        return result(False, [], ["Nothing in this patient's record relates to the question"], info)

    provider, reason = select_provider()
    if provider and not generate:
        reason = PREPARING
    elif provider:
        try:
            draft = provider.generate(
                prompts.ANSWER,
                f"{prompts.evidence_block(items)}\n\nClinician's question: {question}",
                AnswerDraft,
            )
            statements, withheld = filter_statements(draft.statements, items)
            info = GenerationInfo(
                provider=provider.name, model=provider.model, mode="generative", withheld_statements=withheld
            )
            if withheld:
                info.notice = (
                    f"{withheld} statement(s) were withheld because the cited evidence did not support them."
                )
            ok = draft.can_answer and bool(statements)
            if not ok and (abnormal_only or _record_answers(question)):
                # The record holds the answer itself, so a small model's hesitation must not hide it.
                quoted = _extractive(items, wanted, _is_risk_question(question))
                if quoted:
                    info = GenerationInfo(
                        provider="offline", model="extractive", mode=EXTRACTIVE,
                        notice="The language model gave no supported answer, so the matching record entries are "
                        f"quoted instead. {EXTRACTIVE_NOTE}",
                    )  # fmt: skip
                    return result(True, quoted, [], info)
            missing = safe_notes(draft.missing_evidence)
            if not ok and not missing:
                missing = ["The retrieved records do not establish an answer"]
            answered = result(ok, statements if ok else [], missing, info)
            if not ok:  # show what was checked, so the clinician can read the closest records directly
                answered.supporting_evidence = items[:6]
            return answered
        except ProviderError as exc:
            log.warning("generation failed", extra={"provider": provider.name, "error_type": str(exc)})
            reason = f"{exc}."
    statements = _extractive(items, wanted, _is_risk_question(question))
    info = GenerationInfo(
        provider="offline", model="extractive", mode=EXTRACTIVE, notice=f"{reason} {EXTRACTIVE_NOTE}"
    )
    missing = [] if statements else ["The retrieved records do not establish an answer"]
    initial = result(bool(statements), statements, missing, info)
    if reason == PREPARING:
        initial.supporting_evidence = items
    return initial


def _extractive(items: list[EvidenceItem], wanted: set[str], risk: bool) -> list[Statement]:
    """Quotes the best passages verbatim. Adds nothing of its own."""
    kinds = {
        "lab": {"lab"}, "vital": {"vital"}, "medication": {"medication"}, "allergy": {"allergy"},
        "history": {"diagnosis", "encounter"}, "diagnosis": {"diagnosis"}, "admission": {"encounter"},
        "inconsistency": {"discrepancy"},
    }  # fmt: skip
    allowed = set().union(*(kinds.get(w, set()) for w in wanted))
    if risk:
        allowed |= {"prediction", "lab", "vital", "diagnosis"}
    chosen = [i for i in items if i.source_type in allowed] if allowed else items
    return [Statement(text=i.excerpt[:600], evidence_ids=[i.label]) for i in chosen[:6]]


def _summary_evidence(facts: list[Passage], chunks: list[Passage]) -> list[Passage]:
    if _budget(20) == 20:
        return (facts + chunks)[:20]
    # Keep one of each kind of record first, then the most abnormal results.
    kinds = ("encounter", "diagnosis", "allergy", "discrepancy", "prediction")
    core = [next((p for p in facts if p.source_type == k), None) for k in kinds]
    rest = [p for p in facts if p.source_type in ("lab", "vital")]
    return [p for p in core if p] + rest[:5]


def summarize(db: Session, patient: Patient, assessment: Assessment | None = None) -> ClinicalSummary:
    ctx = gather(db, patient, assessment)
    notable = facts_module.notable(ctx.chart)
    wanted = {c for _, c in notable[:8]}
    core = {"encounter", "diagnosis", "medication", "allergy", "discrepancy", "prediction"}
    chosen = [p for p in ctx.facts if p.source_type in core][:9]
    chosen += [p for p in ctx.facts if p.topics & wanted]
    chunks, _ = load_chunks(db, patient)
    chunks.sort(
        key=lambda p: (
            p.recorded_at is None,
            -(p.recorded_at.timestamp() if p.recorded_at else 0),
            p.start_char or 0,
        )
    )
    items = _label(_summary_evidence(chosen, chunks[:4]))

    provider, reason = select_provider()
    draft_overview: list[Statement] = []
    factors: list[Statement] = []
    notes: list[str] = []
    info: GenerationInfo | None = None
    missing = list(ctx.missing)
    if provider:
        try:
            draft = provider.generate(prompts.SUMMARY, prompts.evidence_block(items), SummaryDraft)
            draft_overview, w1 = filter_statements(draft.overview, items)
            factors, w2 = filter_statements(draft.identified_risk_factors, items)
            if draft_overview:
                info = GenerationInfo(
                    provider=provider.name,
                    model=provider.model,
                    mode="generative",
                    withheld_statements=w1 + w2,
                )
                if w1 + w2:
                    info.notice = f"{w1 + w2} statement(s) were withheld because the cited evidence did not support them."
                notes = safe_notes(draft.uncertainty_notes)
                # What is missing comes only from record checks: the model sees a selection of the record,
                # so it cannot tell "not recorded" from "not shown to me".
            else:
                reason = "No generated statement passed the evidence checks."
        except ProviderError as exc:
            log.warning("generation failed", extra={"provider": provider.name, "error_type": str(exc)})
            reason = f"{exc}."
    if info is None:
        info = GenerationInfo(
            provider="offline", model="extractive", mode=EXTRACTIVE, notice=f"{reason} {EXTRACTIVE_NOTE}"
        )
        draft_overview = [
            Statement(text=i.excerpt, evidence_ids=[i.label])
            for i in items
            if i.source_type in ("encounter", "diagnosis", "medication")
        ][:4]
        factors = [
            Statement(text=i.excerpt, evidence_ids=[i.label])
            for i in items
            if i.source_type in ("lab", "vital")
        ][:8]
    notes += [d.text for d in ctx.discrepancies]
    return ClinicalSummary(
        patient_id=patient.mrn, assessment_summary=" ".join(s.text for s in draft_overview), overview=draft_overview,
        identified_risk_factors=factors, supporting_evidence=_cited(items, draft_overview, factors),
        missing_information=missing, uncertainty_notes=notes, generation=info,
    )  # fmt: skip
