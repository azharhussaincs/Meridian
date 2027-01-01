"""Turning uploaded bytes into clean text, and text into chunks that keep their source offsets."""

import csv
import io
import json
import re
import unicodedata
from dataclasses import dataclass

from pypdf import PdfReader

HEADING = re.compile(
    r"^(?P<name>[A-Z][A-Za-z /&-]{2,60}):?[ \t]*$|^(?P<inline>[A-Z][A-Za-z /&-]{2,40}):[ \t]+\S", re.M
)
SECTIONS = {
    "presenting complaint", "history of presenting complaint", "past medical history", "medical history",
    "medications", "current medications", "discharge medications", "allergies", "examination", "observations",
    "vital signs", "investigations", "laboratory results", "impression", "assessment", "plan", "diagnosis",
    "diagnoses", "discharge diagnosis", "progress", "hospital course", "follow up", "social history",
    "family history", "procedures", "subjective", "objective", "summary",
}  # fmt: skip


NAME_KEYS = {"test", "name", "analyte", "parameter", "measurement", "component", "test_name"}
VALUE_KEYS = {"value", "result", "reading"}
UNIT_KEYS = {"unit", "units"}


def _result_line(row: dict) -> str | None:
    """Writes a tabular result as "Haemoglobin: 101 g/L; date: ...", so the value stays next to its test."""
    keys = {str(k).strip().lower().replace(" ", "_"): k for k in row}

    def pick(options: set[str]) -> str | None:
        return next((keys[k] for k in keys if k in options and row[keys[k]] not in (None, "")), None)

    name, value, unit = pick(NAME_KEYS), pick(VALUE_KEYS), pick(UNIT_KEYS)
    if not name or not value or any(isinstance(v, dict | list) for v in row.values()):
        return None
    line = f"{row[name]}: {row[value]}{f' {row[unit]}' if unit else ''}"
    rest = [f"{str(k).replace('_', ' ')}: {v}" for k, v in row.items() if k not in (name, value, unit) and v]
    return "; ".join([line, *rest])


def _flatten(value: object, path: str = "") -> list[str]:
    if isinstance(value, dict) and (line := _result_line(value)):
        return [line]
    if isinstance(value, dict):
        return [line for k, v in value.items() for line in _flatten(v, f"{path} {k}".strip())]
    if isinstance(value, list):
        if all(not isinstance(v, dict | list) for v in value):
            return [f"{path}: {', '.join(map(str, value))}"]
        return [line for v in value for line in _flatten(v, path)]
    return [f"{path}: {value}"]


def extract_text(data: bytes, content_type: str) -> str:
    if content_type == "application/pdf":
        text = "\n\n".join(page.extract_text() or "" for page in PdfReader(io.BytesIO(data)).pages)
    else:
        text = data.decode("utf-8-sig")
        if content_type == "application/json":
            text = "\n".join(line.replace("_", " ") for line in _flatten(json.loads(text)))
        elif content_type == "text/csv":
            rows = csv.DictReader(io.StringIO(text))
            text = "\n".join(
                _result_line(cells) or "; ".join(f"{k.replace('_', ' ')}: {v}" for k, v in cells.items())
                for row in rows
                if (cells := {k: v for k, v in row.items() if k and v})
            )
    return clean(text)


def clean(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).replace("\r\n", "\n").replace("\r", "\n")
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c)[0] != "C")
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", re.sub(r" *\n *", "\n", text)).strip()


def sections(text: str) -> list[tuple[int, str]]:
    found = []
    for m in HEADING.finditer(text):
        name = (m["name"] or m["inline"]).strip()
        if name.lower() in SECTIONS:
            found.append((m.start(), name))
    return found


def section_at(marks: list[tuple[int, str]], position: int) -> str | None:
    return next((name for start, name in reversed(marks) if start <= position), None)


@dataclass(frozen=True)
class Chunk:
    ordinal: int
    section: str | None
    start: int
    end: int
    text: str


def chunk(text: str, size: int = 700) -> list[Chunk]:
    """Splits at section boundaries first, then at line or sentence ends. `text[start:end]` is always the chunk."""
    marks = sections(text)
    starts = sorted({0, *[s for s, _ in marks]})
    chunks: list[Chunk] = []
    for begin, stop in zip(starts, [*starts[1:], len(text)], strict=True):
        pos = begin
        while pos < stop:
            end = min(pos + size, stop)
            if end < stop:
                breaks = [m.end() for m in re.finditer(r"\n|(?<=[.;]) ", text[pos:end])]
                if breaks and breaks[-1] > size // 3:
                    end = pos + breaks[-1]
            piece = text[pos:end]
            left = len(piece) - len(piece.lstrip())
            body = piece.strip()
            if body:
                start = pos + left
                chunks.append(Chunk(len(chunks), section_at(marks, start), start, start + len(body), body))
            pos = end
    return chunks
