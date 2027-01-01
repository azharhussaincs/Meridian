"""What an LLM is allowed to return. There is deliberately no field for a probability, score or risk category."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CitedStatement(Strict):
    text: str = Field(
        min_length=3, max_length=700, description="One factual statement drawn from the evidence"
    )
    evidence_ids: list[str] = Field(description="Labels of the evidence that supports it, such as E3")


class AnswerDraft(Strict):
    can_answer: bool = Field(description="False when the evidence does not establish the answer")
    statements: list[CitedStatement] = Field(max_length=12)
    missing_evidence: list[str] = Field(
        max_length=8, description="Information that would be needed but is absent"
    )


class SummaryDraft(Strict):
    overview: list[CitedStatement] = Field(max_length=8)
    identified_risk_factors: list[CitedStatement] = Field(max_length=10)
    uncertainty_notes: list[str] = Field(max_length=6)


class ExtractionItem(Strict):
    kind: Literal["diagnosis", "symptom", "medication", "allergy", "procedure"]
    quote: str = Field(min_length=2, max_length=200, description="Exact words copied from the note")
    negated: bool


class ExtractionDraft(Strict):
    entities: list[ExtractionItem] = Field(max_length=60)


class Statement(BaseModel):
    text: str
    evidence_ids: list[str]


class EvidenceItem(BaseModel):
    label: str
    source_type: str
    source_ids: list[str] = []
    document_id: str | None = None
    start_char: int | None = None
    end_char: int | None = None
    title: str
    excerpt: str
    recorded_at: str | None = None
    score: float | None = None


class GenerationInfo(BaseModel):
    provider: str
    model: str
    mode: Literal["generative", "extractive"]
    notice: str | None = None
    withheld_statements: int = 0


class ClinicalSummary(BaseModel):
    patient_id: str
    assessment_summary: str
    overview: list[Statement]
    identified_risk_factors: list[Statement]
    supporting_evidence: list[EvidenceItem]
    missing_information: list[str]
    uncertainty_notes: list[str]
    clinical_review_required: Literal[True] = True
    generation: GenerationInfo


class GroundedAnswer(BaseModel):
    patient_id: str
    question: str
    established: bool
    statements: list[Statement]
    supporting_evidence: list[EvidenceItem]
    missing_information: list[str]
    clinical_review_required: Literal[True] = True
    generation: GenerationInfo
