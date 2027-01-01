import math
import re
from collections import Counter

import faiss
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.lexicon import MEASURES
from app.models import ClinicalDocument, DocumentChunk, Patient
from app.rag.embeddings import active_name, embed, tokens
from app.rag.facts import Passage
from app.rag.guard import neutralize

STOP = set(
    "a an and any are as at be been by did do does for from had has have how in is it its me of on or patient show tell that the their there these they this to was were what when which who why with s".split()
)
TOPIC_WORDS = {
    "lab": r"lab(orator(y|ies))?s?|blood results?|test results?|results",
    "vital": r"vital(s| signs)?|observations?|obs",
    "medication": r"medications?|drugs?|medicines?|taking|prescri\w+|treatment",
    "allergy": r"allerg\w+|intoleran\w+",
    "history": r"history|summar\w+|background|comorbid\w+|overview",
    "admission": r"admi(t|ssion)\w*|hospital\w*",
    "diagnosis": r"diagnos\w+|conditions?|problems?|comorbid\w+",
    "inconsistency": r"inconsisten\w+|discrepan\w+|conflict\w*|contradict\w*|disagree\w*",
}
_CHANGE = re.compile(r"\b(chang\w*|trends?|worsen\w*|improv\w*)\b", re.I)
_TOPICS = {k: re.compile(rf"\b({v})\b", re.I) for k, v in TOPIC_WORDS.items()}


def topics_of(question: str) -> set[str]:
    found = {k for k, r in _TOPICS.items() if r.search(question)}
    for code, (_, names, _) in MEASURES.items():
        if any(re.search(rf"\b{re.escape(n)}\b", question, re.I) for n in names):
            found.add(code)
    if re.search(r"\b(blood pressure|bp)\b", question, re.I):
        found |= {"systolic_bp", "diastolic_bp"}
    # "Changes in the patient's condition" asks how measurements moved, not for the diagnosis list.
    if _CHANGE.search(question) and not found - {"diagnosis"}:
        found = {"lab", "vital"}
    return found


def load_chunks(db: Session, patient: Patient) -> tuple[list[Passage], np.ndarray]:
    """Reads one patient's chunks only. The caller must already have checked access to `patient`."""
    rows = db.execute(
        select(DocumentChunk, ClinicalDocument.title, ClinicalDocument.document_date)
        .join(ClinicalDocument, ClinicalDocument.id == DocumentChunk.document_id)
        .where(
            DocumentChunk.patient_id == patient.id, ClinicalDocument.patient_id == patient.id,
            DocumentChunk.embedding_model == active_name(), ClinicalDocument.status == "ready",
        )
    ).all()  # fmt: skip
    passages = [
        Passage(
            "document", f"{title}{f', {c.section}' if c.section else ''}", neutralize(c.text) if c.flagged else c.text,
            [str(c.id)], str(c.document_id), c.start_char, c.end_char, when,
        )
        for c, title, when in rows
    ]  # fmt: skip
    vectors = (
        np.stack([np.frombuffer(c.embedding, np.float32) for c, _, _ in rows])
        if rows
        else np.empty((0, 0), np.float32)
    )
    return passages, vectors


def _bm25(query: list[str], docs: list[list[str]]) -> np.ndarray:
    n = len(docs)
    average = sum(map(len, docs)) / max(n, 1) or 1
    frequency = Counter(t for d in docs for t in set(d))
    scores = np.zeros(n)
    for i, doc in enumerate(docs):
        counts = Counter(doc)
        for t in query:
            if counts[t]:
                idf = math.log(1 + (n - frequency[t] + 0.5) / (frequency[t] + 0.5))
                scores[i] += idf * counts[t] * 2.5 / (counts[t] + 1.5 * (0.25 + 0.75 * len(doc) / average))
    return scores


def retrieve(
    db: Session, patient: Patient, question: str, facts: list[Passage], limit: int = 12
) -> tuple[list[Passage], bool]:
    """Hybrid search over one patient's documents and structured record.

    A FAISS index is built per request from that patient's vectors alone, so there is no shared index that a missing
    filter could leak from. Returns the passages and whether any of them is genuinely related to the question.
    """
    chunks, vectors = load_chunks(db, patient)
    passages = facts + chunks
    if not passages:
        return [], False
    fact_vectors = (
        embed([f"{p.title}. {p.text}" for p in facts])
        if facts
        else np.empty((0, vectors.shape[1]), np.float32)
    )
    matrix = np.vstack([m for m in (fact_vectors, vectors) if len(m)]).astype(np.float32)
    index = faiss.IndexFlatIP(matrix.shape[1])
    index.add(matrix)
    similarity, order = index.search(embed([question]), len(passages))
    dense = np.zeros(len(passages))
    dense[order[0]] = similarity[0]

    query = [t for t in tokens(question) if t not in STOP]
    lexical = _bm25(query, [tokens(f"{p.title} {p.text}") for p in passages])
    wanted = topics_of(question)
    ranks = np.zeros(len(passages))
    for scores in (dense, lexical):  # reciprocal rank fusion
        for rank, i in enumerate(np.argsort(-scores, kind="stable")):
            if scores[i] > 0:
                ranks[i] += 1 / (60 + rank)
    for i, p in enumerate(passages):
        p.score = float(ranks[i] + (0.05 * len(wanted & p.topics)) + p.boost)
    ranked = sorted(range(len(passages)), key=lambda i: -passages[i].score)

    chosen, per_document = [], Counter()
    for i in ranked:
        p = passages[i]
        if p.document_id and per_document[p.document_id] >= 3:
            continue
        per_document[p.document_id] += 1
        chosen.append(p)
        if len(chosen) == limit:
            break
    related = bool(any(wanted & p.topics for p in passages)) or bool(
        dense.max() >= (0.42 if active_name() != "hashing-512" else 0.35)
    )
    return chosen, related
