"""Rule-based clinical entity extraction. Every entity carries the exact span it came from:
`text[entity.start:entity.end] == entity.text`."""

import re
from dataclasses import dataclass
from datetime import date, datetime

from app.ai.lexicon import ALLERGENS, DIAGNOSES, MEASURES, MEDICATIONS, PROCEDURES, SYMPTOMS
from app.ml.features import LABS, VITALS
from app.rag.text import section_at, sections

NEGATION = re.compile(
    r"\b(no|not|denies|denied|without|nil|negative for|no evidence of|no history of|ruled out)\b[^.;:\n]*$",
    re.I,
)
NEGATION_END = re.compile(r"\b(but|however|although|except|presents with|reports)\b", re.I)
FAMILY = re.compile(
    r"\b(family history|mother|father|brother|sister|sibling|maternal|paternal)\b[^.;\n]*$", re.I
)
UNCERTAIN = re.compile(r"\b(possible|probable|suspected|query|likely|differential|\?)\s*[^.;:\n]*$", re.I)
NUMBER = r"(?P<value>\d{1,4}(?:\.\d{1,2})?)"
DOSE = re.compile(
    r"^[ ,]*(?P<dose>\d+(?:\.\d+)? ?(?:mg|g|mcg|micrograms|units|ml|L)(?:/\d+ ?(?:mg|h|hours))?)?[ ,]*"
    r"(?P<route>oral|orally|po|iv|intravenous|sc|subcutaneous|inhaled|im)?[ ,]*"
    r"(?P<freq>once daily|twice daily|three times daily|four times daily|every \d+ hours|at night|as required|daily|od|bd|tds|qds|prn)?",
    re.I,
)
ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?\b")
LONG_DATE = re.compile(
    r"\b(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b"
)
ALLERGY_CONTEXT = re.compile(r"\b(allerg\w*|intoleran\w*|anaphyla\w*|adverse reaction)\b", re.I)
NO_ALLERGY = re.compile(r"\b(no known (?:drug )?allergies|nkda|nka)\b", re.I)


@dataclass(frozen=True)
class Entity:
    kind: str
    text: str
    start: int
    end: int
    normalized: str | None = None
    code: str | None = None
    code_system: str | None = None
    value: float | None = None
    unit: str | None = None
    qualifier: str | None = None
    negated: bool = False
    section: str | None = None


def _terms(terms: list[str]) -> re.Pattern:
    ordered = sorted(terms, key=len, reverse=True)
    return re.compile(r"(?<![\w-])(" + "|".join(map(re.escape, ordered)) + r")(?![\w-])", re.I)


_DX, _SX, _RX, _PX = _terms(list(DIAGNOSES)), _terms(SYMPTOMS), _terms(MEDICATIONS), _terms(PROCEDURES)
_ALG = _terms(ALLERGENS)
_MEASURES = {
    code: re.compile(
        rf"(?<!\w)(?:{'|'.join(map(re.escape, names))})(?!\w)(?: (?:is|was|of|at))?[ :=]*{NUMBER} ?(?P<unit>{unit})?",
        re.I,
    )
    for code, (_, names, unit) in MEASURES.items()
}
_BP = re.compile(
    r"(?<!\w)(?:blood pressure|bp)(?!\w)(?: (?:is|was|of|at))?[ :=]*(?P<sys>\d{2,3})/(?P<dia>\d{2,3})(?: ?mmHg)?",
    re.I,
)


def _before(text: str, start: int) -> str:
    """Text earlier in the same sentence, cut at words that end a negation."""
    window = text[max(0, start - 100) : start]
    window = re.split(r"[.;\n]", window)[-1]
    return NEGATION_END.split(window)[-1]


def extract(text: str) -> list[Entity]:
    marks = sections(text)
    found: list[Entity] = []
    taken: list[tuple[int, int]] = []

    def add(kind: str, start: int, end: int, **kw) -> None:
        if any(s < end and start < e for s, e in taken):
            return
        taken.append((start, end))
        found.append(Entity(kind, text[start:end], start, end, section=section_at(marks, start), **kw))

    def allergy_context(start: int, section: str | None) -> bool:
        if section and "allerg" in section.lower():
            return True
        line = text[text.rfind("\n", 0, start) + 1 : start]
        return bool(ALLERGY_CONTEXT.search(re.split(r"[.;]", line)[-1]))

    for m in NO_ALLERGY.finditer(text):
        add("allergy", *m.span(), normalized="No known allergies", negated=True)
    for m in _ALG.finditer(text):
        if allergy_context(m.start(), section_at(marks, m.start())):
            tail = re.match(r"\s*[(:-]\s*([a-z ]{3,40})", text[m.end() : m.end() + 50], re.I)
            add("allergy", *m.span(), normalized=m[0].lower(), qualifier=tail[1].strip() if tail else None,
                negated=bool(NEGATION.search(_before(text, m.start()))))  # fmt: skip

    for m in _BP.finditer(text):
        if section_ok(m):
            add(
                "vital",
                *m.span(),
                normalized="systolic_bp",
                value=float(m["sys"]),
                unit="mmHg",
                qualifier=f"diastolic {m['dia']}",
            )
    for code, pattern in _MEASURES.items():
        kind = MEASURES[code][0]
        spec = (VITALS | LABS)[code]
        for m in pattern.finditer(text):
            value = float(m["value"])
            if not spec.minimum <= value <= spec.maximum:
                continue  # wrong unit or misread; never guess a conversion
            add(kind, *m.span(), normalized=code, value=value, unit=spec.unit if m["unit"] else None,
                qualifier=None if m["unit"] else "unit not stated")  # fmt: skip

    for m in _DX.finditer(text):
        name, code = DIAGNOSES[m[0].lower()]
        before = _before(text, m.start())
        section = (section_at(marks, m.start()) or "").lower()
        qualifier = "family history" if FAMILY.search(before) or "family" in section else None
        if not qualifier and UNCERTAIN.search(before):
            qualifier = "uncertain"
        add("diagnosis", *m.span(), normalized=name, code=code, code_system="ICD-10-CM", qualifier=qualifier,
            negated=bool(NEGATION.search(before)))  # fmt: skip
    for m in _RX.finditer(text):
        d = DOSE.match(text[m.end() : m.end() + 80])
        parts = [d[g] for g in ("dose", "route", "freq") if d and d[g]]
        add("medication", *m.span(), normalized=m[0].lower(), qualifier=" | ".join(parts) or None,
            negated=bool(re.search(r"\b(stopped|discontinued|held|withheld)\b", _before(text, m.start()), re.I)))  # fmt: skip
    for pattern, kind in ((_SX, "symptom"), (_PX, "procedure")):
        for m in pattern.finditer(text):
            add(
                kind,
                *m.span(),
                normalized=m[0].lower(),
                negated=bool(NEGATION.search(_before(text, m.start()))),
            )

    for m in ISO_DATE.finditer(text):
        try:
            iso = datetime(*(int(g) for g in m.groups() if g)).isoformat()
        except ValueError:
            continue
        add("date", *m.span(), normalized=iso)
    for m in LONG_DATE.finditer(text):
        try:
            add("date", *m.span(), normalized=datetime.strptime(m[0], "%d %B %Y").date().isoformat())
        except ValueError:
            continue
    return sorted(found, key=lambda e: e.start)


def section_ok(m: re.Match) -> bool:
    return 40 <= int(m["sys"]) <= 280 and 20 <= int(m["dia"]) < int(m["sys"])


def first_date(entities: list[Entity]) -> date | datetime | None:
    value = next((e.normalized for e in entities if e.kind == "date"), None)
    return datetime.fromisoformat(value) if value else None
