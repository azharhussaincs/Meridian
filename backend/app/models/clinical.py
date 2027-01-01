import uuid
from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, CreatedMixin, IdMixin, utcnow
from app.models.identity import User


def patient_fk(index: bool = True) -> Mapped[uuid.UUID]:
    return mapped_column(ForeignKey("patients.id", ondelete="CASCADE"), index=index)


class Patient(IdMixin, CreatedMixin, Base):
    __tablename__ = "patients"
    __table_args__ = (CheckConstraint("sex in ('female','male')", name="sex"),)
    mrn: Mapped[str] = mapped_column(String(20), unique=True)
    given_name: Mapped[str] = mapped_column(String(80))
    family_name: Mapped[str] = mapped_column(String(80), index=True)
    birth_date: Mapped[date]
    sex: Mapped[str] = mapped_column(String(8))
    admission_status: Mapped[str] = mapped_column(String(16), index=True, default="outpatient")
    primary_diagnosis: Mapped[str | None] = mapped_column(String(200))
    assigned_clinician_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    is_synthetic: Mapped[bool] = mapped_column(default=True)
    scenario: Mapped[str | None] = mapped_column(String(80))
    updated_at: Mapped[datetime] = mapped_column(default=utcnow, onupdate=utcnow)
    assigned_clinician: Mapped[User | None] = relationship(lazy="joined")

    @property
    def full_name(self) -> str:
        return f"{self.given_name} {self.family_name}"


class CareTeamMember(CreatedMixin, Base):
    __tablename__ = "care_team_members"
    patient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("patients.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True
    )


class Encounter(IdMixin, Base):
    __tablename__ = "encounters"
    patient_id: Mapped[uuid.UUID] = patient_fk()
    kind: Mapped[str] = mapped_column(String(20), default="inpatient")
    ward: Mapped[str | None] = mapped_column(String(80))
    reason: Mapped[str] = mapped_column(String(200))
    admitted_at: Mapped[datetime]
    discharged_at: Mapped[datetime | None]
    icu_transfer_at: Mapped[datetime | None]
    disposition: Mapped[str | None] = mapped_column(String(80))


class Diagnosis(IdMixin, Base):
    __tablename__ = "diagnoses"
    patient_id: Mapped[uuid.UUID] = patient_fk()
    encounter_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("clinical_documents.id"), index=True
    )
    code: Mapped[str | None] = mapped_column(String(12), index=True)
    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(12), default="active")
    recorded_on: Mapped[date]


class Medication(IdMixin, Base):
    __tablename__ = "medications"
    patient_id: Mapped[uuid.UUID] = patient_fk()
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("clinical_documents.id"), index=True
    )
    name: Mapped[str] = mapped_column(String(120))
    dose: Mapped[str | None] = mapped_column(String(60))
    route: Mapped[str | None] = mapped_column(String(30))
    frequency: Mapped[str | None] = mapped_column(String(60))
    started_on: Mapped[date | None]
    stopped_on: Mapped[date | None]


class Allergy(IdMixin, Base):
    __tablename__ = "allergies"
    patient_id: Mapped[uuid.UUID] = patient_fk()
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("clinical_documents.id"), index=True
    )
    substance: Mapped[str] = mapped_column(String(120))
    reaction: Mapped[str | None] = mapped_column(String(200))
    severity: Mapped[str | None] = mapped_column(String(20))
    recorded_on: Mapped[date]


class Observation(IdMixin, Base):
    """A vital sign. `code` is one of the keys of app.ml.features.VITALS."""

    __tablename__ = "observations"
    __table_args__ = (Index("ix_observations_series", "patient_id", "code", "observed_at"),)
    patient_id: Mapped[uuid.UUID] = patient_fk(index=False)
    encounter_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("clinical_documents.id"), index=True
    )
    code: Mapped[str] = mapped_column(String(40))
    value: Mapped[float]
    unit: Mapped[str] = mapped_column(String(20))
    observed_at: Mapped[datetime]


class LabResult(IdMixin, Base):
    __tablename__ = "lab_results"
    __table_args__ = (Index("ix_lab_results_series", "patient_id", "code", "observed_at"),)
    patient_id: Mapped[uuid.UUID] = patient_fk(index=False)
    encounter_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("clinical_documents.id"), index=True
    )
    code: Mapped[str] = mapped_column(String(40))
    value: Mapped[float]
    unit: Mapped[str] = mapped_column(String(20))
    ref_low: Mapped[float | None]
    ref_high: Mapped[float | None]
    observed_at: Mapped[datetime]


class ClinicalDocument(IdMixin, CreatedMixin, Base):
    __tablename__ = "clinical_documents"
    patient_id: Mapped[uuid.UUID] = patient_fk()
    encounter_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(40))
    document_date: Mapped[datetime | None]
    filename: Mapped[str | None] = mapped_column(String(200))
    content_type: Mapped[str] = mapped_column(String(80), default="text/plain")
    storage_key: Mapped[str | None] = mapped_column(String(80))
    sha256: Mapped[str] = mapped_column(String(64))
    text: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="pending")
    error: Mapped[str | None] = mapped_column(String(300))
    injection_flags: Mapped[int] = mapped_column(default=0)
    uploaded_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class DocumentChunk(IdMixin, Base):
    __tablename__ = "document_chunks"
    __table_args__ = (Index("ix_document_chunks_patient_id_model", "patient_id", "embedding_model"),)
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("clinical_documents.id", ondelete="CASCADE"), index=True
    )
    patient_id: Mapped[uuid.UUID] = patient_fk(index=False)
    ordinal: Mapped[int]
    section: Mapped[str | None] = mapped_column(String(80))
    start_char: Mapped[int]
    end_char: Mapped[int]
    text: Mapped[str] = mapped_column(Text)
    flagged: Mapped[bool] = mapped_column(default=False)
    embedding_model: Mapped[str] = mapped_column(String(120))
    embedding: Mapped[bytes]


class ExtractedEntity(IdMixin, CreatedMixin, Base):
    __tablename__ = "extracted_entities"
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("clinical_documents.id", ondelete="CASCADE"), index=True
    )
    patient_id: Mapped[uuid.UUID] = patient_fk()
    kind: Mapped[str] = mapped_column(String(20))
    text: Mapped[str] = mapped_column(String(300))
    normalized: Mapped[str | None] = mapped_column(String(200))
    code: Mapped[str | None] = mapped_column(String(20))
    code_system: Mapped[str | None] = mapped_column(String(20))
    value: Mapped[float | None]
    unit: Mapped[str | None] = mapped_column(String(20))
    qualifier: Mapped[str | None] = mapped_column(String(120))
    negated: Mapped[bool] = mapped_column(default=False)
    start_char: Mapped[int]
    end_char: Mapped[int]
    section: Mapped[str | None] = mapped_column(String(80))
    method: Mapped[str] = mapped_column(String(20), default="rules")
    review_status: Mapped[str] = mapped_column(String(12), default="pending")
    reviewed_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    promoted: Mapped[bool] = mapped_column(default=False)
