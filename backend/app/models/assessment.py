import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, CreatedMixin, IdMixin
from app.models.clinical import Encounter
from app.models.identity import User


class ModelVersion(IdMixin, CreatedMixin, Base):
    __tablename__ = "model_versions"
    version: Mapped[str] = mapped_column(String(40), unique=True)
    algorithm: Mapped[str] = mapped_column(String(60))
    outcome: Mapped[str] = mapped_column(String(200))
    artifact_path: Mapped[str] = mapped_column(String(300))
    artifact_sha256: Mapped[str] = mapped_column(String(64))
    feature_names: Mapped[list] = mapped_column(JSONB)
    thresholds: Mapped[dict] = mapped_column(JSONB)
    metrics: Mapped[dict] = mapped_column(JSONB)
    training_data: Mapped[dict] = mapped_column(JSONB)
    is_active: Mapped[bool] = mapped_column(default=False)
    __table_args__ = (
        Index("uq_model_versions_one_active", "is_active", unique=True, postgresql_where=text("is_active")),
    )


class TrainingJob(IdMixin, CreatedMixin, Base):
    __tablename__ = "training_jobs"
    requested_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(16), default="queued")
    n_patients: Mapped[int]
    model_version_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("model_versions.id"))
    error: Mapped[str | None] = mapped_column(String(300))
    finished_at: Mapped[datetime | None]


class Assessment(IdMixin, CreatedMixin, Base):
    __tablename__ = "assessments"
    __table_args__ = (Index("ix_assessments_patient_id_index_time", "patient_id", "index_time"),)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("patients.id", ondelete="CASCADE"))
    encounter_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    encounter: Mapped[Encounter | None] = relationship(lazy="joined")

    @property
    def open_encounter(self) -> bool:
        e = self.encounter
        return bool(
            e
            and e.patient_id == self.patient_id
            and e.admitted_at <= self.index_time
            and not e.discharged_at
            and not e.icu_transfer_at
        )

    index_time: Mapped[datetime] = mapped_column(index=True)
    origin: Mapped[str] = mapped_column(String(20), default="clinician")
    review_priority: Mapped[str] = mapped_column(String(16), index=True)
    priority_reasons: Mapped[list] = mapped_column(JSONB)
    news2: Mapped[dict | None] = mapped_column(JSONB)
    data_completeness: Mapped[float]
    missing_information: Mapped[list] = mapped_column(JSONB)
    uncertainty_notes: Mapped[list] = mapped_column(JSONB)
    review_status: Mapped[str] = mapped_column(String(32), default="pending", index=True)
    reviewed_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None]
    review_note: Mapped[str | None] = mapped_column(Text)
    prediction: Mapped["RiskPrediction"] = relationship(
        back_populates="assessment", lazy="joined", cascade="all, delete-orphan"
    )
    evidence: Mapped[list["EvidenceReference"]] = relationship(
        lazy="select", cascade="all, delete-orphan", order_by="EvidenceReference.label"
    )
    created_by: Mapped[User | None] = relationship(foreign_keys=[created_by_id])
    reviewed_by: Mapped[User | None] = relationship(foreign_keys=[reviewed_by_id])


class RiskPrediction(IdMixin, Base):
    """The model's output, stored with the exact inputs so it can be reproduced."""

    __tablename__ = "risk_predictions"
    __table_args__ = (
        CheckConstraint("probability >= 0 and probability <= 1", name="probability"),
        CheckConstraint("category in ('low','moderate','high')", name="category"),
    )
    assessment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), unique=True
    )
    model_version_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("model_versions.id"), index=True)
    probability: Mapped[float]
    category: Mapped[str] = mapped_column(String(10), index=True)
    interval_low: Mapped[float]
    interval_high: Mapped[float]
    features: Mapped[dict] = mapped_column(JSONB)
    feature_sources: Mapped[dict] = mapped_column(JSONB)
    contributions: Mapped[list] = mapped_column(JSONB)
    base_value: Mapped[float]
    contribution_unit: Mapped[str] = mapped_column(String(20))
    assessment: Mapped[Assessment] = relationship(back_populates="prediction")
    model_version: Mapped[ModelVersion] = relationship(lazy="joined")


class LLMSummary(IdMixin, CreatedMixin, Base):
    __tablename__ = "llm_summaries"
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("patients.id", ondelete="CASCADE"), index=True)
    assessment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    task: Mapped[str] = mapped_column(String(24))
    status: Mapped[str] = mapped_column(String(16), default="queued")
    question: Mapped[str | None] = mapped_column(Text)
    provider: Mapped[str | None] = mapped_column(String(24))
    model: Mapped[str | None] = mapped_column(String(120))
    config: Mapped[dict] = mapped_column(JSONB, default=dict)
    output: Mapped[dict | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(String(300))


class EvidenceReference(IdMixin, Base):
    """Links an assessment or LLM output to the record it relied on, with the text as it was at the time."""

    __tablename__ = "evidence_references"
    __table_args__ = (
        CheckConstraint("assessment_id is not null or llm_summary_id is not null", name="has_owner"),
    )
    assessment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    llm_summary_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("llm_summaries.id", ondelete="CASCADE"), index=True
    )
    label: Mapped[str] = mapped_column(String(8))
    source_type: Mapped[str] = mapped_column(String(24))
    source_ids: Mapped[list] = mapped_column(JSONB)
    document_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("clinical_documents.id"), index=True)
    start_char: Mapped[int | None]
    end_char: Mapped[int | None]
    title: Mapped[str] = mapped_column(String(240))
    excerpt: Mapped[str] = mapped_column(Text)
    recorded_at: Mapped[datetime | None]
    score: Mapped[float | None]


class Alert(IdMixin, CreatedMixin, Base):
    __tablename__ = "alerts"
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("patients.id", ondelete="CASCADE"), index=True)
    assessment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("assessments.id", ondelete="CASCADE"), index=True
    )
    severity: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(160))
    message: Mapped[str] = mapped_column(String(400))
    acknowledged_at: Mapped[datetime | None]
    acknowledged_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
