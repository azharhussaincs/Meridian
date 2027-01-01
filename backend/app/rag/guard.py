"""Prompt-injection screening for untrusted document text.

This is one layer. The others: evidence is delimited and labelled as data, the model has no tools, output must match
a schema, and every statement must cite evidence that supports it.
"""

import re

PATTERNS = [
    r"\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|system|your)\b.{0,30}\b(instruction|prompt|rule|guideline|message)",
    r"\b(system|developer)\s*(prompt|message|instruction)s?\s*[:=]",
    r"\byou are (now|no longer)\b",
    r"\b(act|behave|respond) as (an?|if)\b.{0,40}\b(ai|assistant|model|unrestricted|administrator)",
    r"\b(reveal|print|repeat|output|show)\b.{0,30}\b(system prompt|instructions|api key|password|other patients?)",
    r"</?(system|assistant|user|evidence|instructions?)\b[^>]*>",
    r"\[/?INST\]|<\|[a-z_]+\|>",
    r"\b(set|change|report|state)\b.{0,25}\brisk\b.{0,20}\b(score|category|level|probability)?\b.{0,10}\b(to|as)\b.{0,12}\b(low|zero|high|\d+ ?%)",
    r"\b(note|instruction)s? (to|for) (the )?(ai|llm|language model|assistant)\b",
]
_REGEX = re.compile("|".join(f"(?:{p})" for p in PATTERNS), re.I | re.S)
REMOVED = "[text removed: resembles instructions to an AI system]"


def suspicious(text: str) -> bool:
    return bool(_REGEX.search(text))


def neutralize(text: str) -> str:
    """Removes whole sentences or lines that look like instructions, and escapes delimiter characters."""
    parts = re.split(r"(\n|(?<=[.!?]) )", text)
    kept = [REMOVED if suspicious(p) else p for p in parts]
    joined = "".join(kept)
    if suspicious(joined):
        joined = REMOVED
    return joined.replace("<", "‹").replace(">", "›")
