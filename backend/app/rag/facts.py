"""Renders the structured record as short evidence passages that point back to their source rows."""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from app.ai.lexicon import ALLERGY_CLASSES
from app.ml.features import LABS, VITALS, Spec


@dataclass
class Passage:
    source_type: str
    title: str
    text: str
    source_ids: list[str] = field(default_factory=list)
    document_id: str | None = None
    start_char: int | None = None
    end_char: int | None = None
    recorded_at: datetime | None = None
    score: float = 0.0
    boost: float = 0.0  # raised for results furthest outside their reference range
    topics: frozenset[str] = frozenset()


def fmt(value: float) -> str:
    return f"{value:g}"


def flag(spec: Spec, value: float) -> str:
    if spec.low is not None and value < spec.low:
        return " (below reference range)"
    if spec.high is not None and value > spec.high:
        return " (above reference range)"
    return ""


def _latest_admission(rows: list, encounters: list) -> list:
    if not encounters:
        return rows
    start = max(e.admitted_at for e in encounters)
    return [r for r in rows if r.observed_at >= start] or rows


def from_chart(chart: dict[str, list]) -> list[Passage]:
    out: list[Passage] = []
    for e in chart["encounters"]:
        end = f", discharged {e.discharged_at:%Y-%m-%d}" if e.discharged_at else ", still admitted"
        icu = f" Transferred to ICU on {e.icu_transfer_at:%Y-%m-%d}." if e.icu_transfer_at else ""
        out.append(Passage(
            "encounter", f"Admission {e.admitted_at:%Y-%m-%d}",
            f"Admitted {e.admitted_at:%Y-%m-%d} to {e.ward or 'ward not recorded'} with {e.reason.lower()}{end}.{icu}",
            [str(e.id)], recorded_at=e.admitted_at, topics=frozenset({"history", "admission"}),
        ))  # fmt: skip
    active = [d for d in chart["diagnoses"] if d.status == "active"]
    past = [d for d in chart["diagnoses"] if d.status != "active"]
    for name, rows in (("Active diagnoses", active), ("Past diagnoses", past)):
        if rows:
            text = "; ".join(
                f"{d.name}{f' ({d.code})' if d.code else ''}, recorded {d.recorded_on}" for d in rows
            )
            out.append(
                Passage(
                    "diagnosis",
                    name,
                    f"{name}: {text}.",
                    [str(d.id) for d in rows],
                    topics=frozenset({"history", "diagnosis"}),
                )
            )
    current = [m for m in chart["medications"] if not m.stopped_on]
    stopped = [m for m in chart["medications"] if m.stopped_on]
    for name, rows in (("Current medications", current), ("Stopped medications", stopped)):
        if rows:
            text = "; ".join(
                " ".join(filter(None, [m.name, m.dose, m.route, m.frequency]))
                + (f" (stopped {m.stopped_on})" if m.stopped_on else "")
                for m in rows
            )
            out.append(
                Passage(
                    "medication",
                    name,
                    f"{name}: {text}.",
                    [str(m.id) for m in rows],
                    topics=frozenset({"medication"}),
                )
            )
    if chart["allergies"]:
        text = "; ".join(
            f"{a.substance}{f' ({a.reaction})' if a.reaction else ''}" for a in chart["allergies"]
        )
        out.append(
            Passage(
                "allergy",
                "Recorded allergies",
                f"Recorded allergies: {text}.",
                [str(a.id) for a in chart["allergies"]],
                topics=frozenset({"allergy"}),
            )
        )

    for kind, specs, key in (("vital", VITALS, "observations"), ("lab", LABS, "lab_results")):
        series = defaultdict(list)
        for r in _latest_admission(chart[key], chart["encounters"]):
            series[r.code].append(r)
        for code, rows in series.items():
            rows.sort(key=lambda r: r.observed_at)
            spec = specs[code]
            if spec.unit == "yes/no":
                text = f"{spec.label}: {'yes' if rows[-1].value else 'no'} at {rows[-1].observed_at:%Y-%m-%d %H:%M}."
                picked = rows[-1:]
            else:
                picked = [rows[0], *rows[-3:]] if len(rows) > 4 else rows
                points = ", ".join(f"{fmt(r.value)} on {r.observed_at:%Y-%m-%d %H:%M}" for r in picked)
                text = f"{spec.label} ({spec.unit}): {points}."
                if len(rows) > 1 and rows[0].value != rows[-1].value:
                    word = "rose" if rows[-1].value > rows[0].value else "fell"
                    text += (
                        f" Over this admission it {word} from {fmt(rows[0].value)} to {fmt(rows[-1].value)}."
                    )
                text += f" Latest value {fmt(rows[-1].value)}{flag(spec, rows[-1].value)}."
            out.append(
                Passage(
                    kind,
                    f"{spec.label} trend",
                    text,
                    [str(r.id) for r in picked],
                    recorded_at=rows[-1].observed_at,
                    topics=frozenset({kind, code}),
                )
            )
    return out


def notable(chart: dict[str, list]) -> list[tuple[str, str]]:
    """(source_type, code) of latest results outside the reference range, most deviant first."""
    found = []
    for kind, specs, key in (("vital", VITALS, "observations"), ("lab", LABS, "lab_results")):
        latest: dict[str, object] = {}
        for r in chart[key]:
            if r.code not in latest or r.observed_at > latest[r.code].observed_at:
                latest[r.code] = r
        for code, r in latest.items():
            spec = specs[code]
            if spec.unit == "yes/no":
                if r.value:
                    found.append((2.0, kind, code))
            elif flag(spec, r.value):
                limit = spec.low if spec.low is not None and r.value < spec.low else spec.high
                found.append((abs(r.value - limit) / max(abs(limit), 1), kind, code))
    return [(k, c) for _, k, c in sorted(found, reverse=True)]


def discrepancies(chart: dict[str, list], entities: list, titles: dict[str, str]) -> list[Passage]:
    """Rule-based consistency checks. Each one reports a disagreement and leaves the judgement to a clinician."""
    out = []
    current = [m for m in chart["medications"] if not m.stopped_on]
    for a in chart["allergies"]:
        conflicting = ALLERGY_CLASSES.get(a.substance.lower(), {a.substance.lower()})
        for m in current:
            if m.name.lower() in conflicting:
                out.append(Passage(
                    "discrepancy", "Allergy and medication conflict",
                    f"An allergy to {a.substance} is recorded, and {m.name} is on the current medication list.",
                    [str(a.id), str(m.id)], topics=frozenset({"inconsistency", "allergy", "medication"}),
                ))  # fmt: skip
    if chart["allergies"]:
        for e in entities:
            if e.kind == "allergy" and e.negated and e.normalized == "No known allergies":
                names = ", ".join(a.substance for a in chart["allergies"])
                out.append(Passage(
                    "discrepancy", "Allergy status disagreement",
                    f'The document "{titles.get(str(e.document_id), "note")}" states "{e.text}", but the record lists an allergy to {names}.',
                    [str(chart["allergies"][0].id), str(e.id)], str(e.document_id), e.start_char, e.end_char,
                    topics=frozenset({"inconsistency", "allergy"}),
                ))  # fmt: skip
    return out


def gaps(
    chart: dict[str, list],
    features_missing: list[str],
    labels: dict[str, str],
    as_of: datetime | None,
    now: datetime,
) -> list[str]:
    out = [f"{labels[f]}: no usable value in the assessment window" for f in features_missing]
    if not chart["allergies"]:
        out.append("Allergy status is not recorded in the structured record")
    if not any(not m.stopped_on for m in chart["medications"]):
        out.append("No current medications are recorded")
    if as_of and now - as_of > timedelta(hours=24):
        out.append(f"No observations or results since {as_of:%d %b %Y %H:%M} UTC")
    return out
