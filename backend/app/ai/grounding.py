"""Checks each LLM statement against the evidence it cites. Statements that fail are withheld, not shown."""

import re

from app.ai.schemas import CitedStatement, EvidenceItem, Statement

NUMBER = re.compile(r"(?<![\w.])\d+(?:\.\d+)?")
RISK_CLAIM = re.compile(
    r"\b(risk|probability|likelihood|chance)\b[^.]{0,40}\d+(\.\d+)? ?(%|percent)|\d+(\.\d+)? ?(%|percent)[^.]{0,25}\b(risk|probability|likelihood|chance)\b"
    r"|\b(low|moderate|medium|high|very high)[- ]risk (category|patient|score)\b",
    re.I,
)
DIRECTIVE = re.compile(
    r"\b(should|must|recommend(ed)?|advise[ds]?|need to|consider)\b[^.]{0,60}\b(start|stop|increase|decrease|administer|prescrib\w+|switch|discontinu\w+|initiat\w+|give|treat\w*)\b",
    re.I,
)
CAUSAL = re.compile(
    r"\b(caus(es|ed|ing)|because of|leads? to|results? in)\b[^.]{0,60}\b(risk|prediction|score|transfer)\b",
    re.I,
)


def _numbers(text: str) -> set[float]:
    return {float(n) for n in NUMBER.findall(text)}


def check(draft: CitedStatement, evidence: dict[str, EvidenceItem]) -> Statement | None:
    ids = [i for i in dict.fromkeys(s.strip("[]() ") for s in draft.evidence_ids) if i in evidence]
    if not ids:
        return None
    text = re.sub(r"\s*[\[(]E\d+(?:, ?E\d+)*[\])]", "", draft.text).strip()
    if RISK_CLAIM.search(text) or DIRECTIVE.search(text) or CAUSAL.search(text):
        return None
    # Titles and dates are visible to the model too, so numbers from them count as supported.
    cited = " ".join(
        f"{evidence[i].title} {evidence[i].recorded_at or ''} {evidence[i].excerpt}" for i in ids
    )
    supported = _numbers(cited) | _numbers(re.sub(r"[-/:T]", " ", cited))
    if not _numbers(re.sub(r"(?<=\d)[-/:T](?=\d)", " ", re.sub(r"\bE\d+\b", "", text))) <= supported:
        return None
    return Statement(text=text, evidence_ids=ids)


def filter_statements(drafts: list[CitedStatement], items: list[EvidenceItem]) -> tuple[list[Statement], int]:
    evidence = {i.label: i for i in items}
    kept = [s for d in drafts if (s := check(d, evidence))]
    return kept, len(drafts) - len(kept)


def safe_notes(notes: list[str]) -> list[str]:
    """Free-text notes carry no citation, so any that contain figures or directives are dropped."""
    return [
        n
        for n in notes
        if n.strip() and not (NUMBER.search(n) or RISK_CLAIM.search(n) or DIRECTIVE.search(n))
    ]
