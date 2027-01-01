import uuid
from datetime import UTC, date, datetime
from typing import Generic, Literal, TypeVar

from pydantic import AliasChoices, BaseModel, ConfigDict, EmailStr, Field, field_validator

T = TypeVar("T")


class Orm(BaseModel):
    model_config = ConfigDict(from_attributes=True, protected_namespaces=())


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    size: int


class LoginIn(Input):
    """`username` takes a username or an email address. `email` is accepted as another name for the same field."""

    username: str = Field(min_length=1, max_length=255, validation_alias=AliasChoices("username", "email"))
    password: str = Field(min_length=1, max_length=200)
    remember: bool = True


class ForgotIn(Input):
    email: EmailStr


class ResetIn(Input):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=12, max_length=200)


class ChangePasswordIn(Input):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=12, max_length=200)


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    username: str | None
    full_name: str
    title: str | None
    role: str
    permissions: list[str]


class TokenOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"  # noqa: S105
    user: UserOut


class UserRow(BaseModel):
    id: uuid.UUID
    email: str
    username: str | None
    created_at: datetime
    last_sign_in_at: datetime | None
    full_name: str
    title: str | None
    role: str
    is_active: bool


class UserIn(Input):
    email: EmailStr
    username: str | None = Field(None, pattern=r"^[a-z0-9][a-z0-9._-]{2,31}$")
    full_name: str = Field(min_length=2, max_length=120)
    title: str | None = Field(None, max_length=120)
    role: Literal["admin", "clinician", "nurse", "analyst"]
    password: str = Field(min_length=12, max_length=200)


class UserUpdate(Input):
    role: Literal["admin", "clinician", "nurse", "analyst"] | None = None
    is_active: bool | None = None


class ClinicianOut(Orm):
    id: uuid.UUID
    full_name: str
    title: str | None


class PatientIn(Input):
    given_name: str = Field(min_length=1, max_length=80)
    family_name: str = Field(min_length=1, max_length=80)
    birth_date: date
    sex: Literal["female", "male"]
    admission_status: Literal["inpatient", "outpatient", "discharged"] = "outpatient"
    primary_diagnosis: str | None = Field(None, max_length=200)
    assigned_clinician_id: uuid.UUID | None = None

    @field_validator("birth_date")
    @classmethod
    def adult(cls, value: date) -> date:
        today = datetime.now(UTC).date()
        age = today.year - value.year - ((today.month, today.day) < (value.month, value.day))
        if not 18 <= age <= 120:
            raise ValueError("The model covers adults, so age must be between 18 and 120")
        return value


class PatientRow(BaseModel):
    id: uuid.UUID
    mrn: str
    full_name: str
    given_name: str
    family_name: str
    birth_date: date
    age: int
    sex: str
    admission_status: str
    primary_diagnosis: str | None
    assigned_clinician: ClinicianOut | None
    is_synthetic: bool
    risk_category: str | None = None
    risk_probability: float | None = None
    review_priority: str | None = None
    review_status: str | None = None
    assessment_open_encounter: bool = False
    last_assessment_id: uuid.UUID | None = None
    last_assessment_at: datetime | None = None


class EncounterOut(Orm):
    id: uuid.UUID
    kind: str
    ward: str | None
    reason: str
    admitted_at: datetime
    discharged_at: datetime | None
    icu_transfer_at: datetime | None
    disposition: str | None


class DiagnosisOut(Orm):
    id: uuid.UUID
    code: str | None
    name: str
    status: str
    recorded_on: date
    source_document_id: uuid.UUID | None


class MedicationOut(Orm):
    id: uuid.UUID
    name: str
    dose: str | None
    route: str | None
    frequency: str | None
    started_on: date | None
    stopped_on: date | None
    source_document_id: uuid.UUID | None


class AllergyOut(Orm):
    id: uuid.UUID
    substance: str
    reaction: str | None
    severity: str | None
    recorded_on: date
    source_document_id: uuid.UUID | None


class ReadingOut(BaseModel):
    id: uuid.UUID
    code: str
    label: str
    value: float
    unit: str
    ref_low: float | None
    ref_high: float | None
    observed_at: datetime
    source_document_id: uuid.UUID | None


class PatientDetail(PatientRow):
    scenario: str | None
    encounters: list[EncounterOut]
    diagnoses: list[DiagnosisOut]
    medications: list[MedicationOut]
    allergies: list[AllergyOut]
    vitals: list[ReadingOut]
    labs: list[ReadingOut]


class VitalsIn(Input):
    observed_at: datetime
    heart_rate: float = Field(ge=20, le=250)
    respiratory_rate: float = Field(ge=4, le=70)
    systolic_bp: float = Field(ge=40, le=280)
    diastolic_bp: float = Field(ge=20, le=180)
    spo2: float = Field(ge=50, le=100)
    temperature: float = Field(ge=30, le=43)
    supplemental_oxygen: bool = False
    altered_consciousness: bool = False

    @field_validator("observed_at")
    @classmethod
    def not_future(cls, value: datetime) -> datetime:
        value = value if value.tzinfo else value.replace(tzinfo=UTC)
        if value > datetime.now(UTC):
            raise ValueError("The observation time cannot be in the future")
        return value


class DocumentOut(Orm):
    id: uuid.UUID
    patient_id: uuid.UUID
    title: str
    kind: str
    document_date: datetime | None
    filename: str | None
    content_type: str
    status: str
    error: str | None
    injection_flags: int
    created_at: datetime


class EntityOut(Orm):
    id: uuid.UUID
    kind: str
    text: str
    normalized: str | None
    code: str | None
    code_system: str | None
    value: float | None
    unit: str | None
    qualifier: str | None
    negated: bool
    start_char: int
    end_char: int
    section: str | None
    method: str
    review_status: str
    promoted: bool


class DocumentDetail(DocumentOut):
    text: str | None
    entities: list[EntityOut]


class EntityReviewIn(Input):
    accept: bool


class EntityReviewOut(BaseModel):
    entity: EntityOut
    message: str


class ExtractIn(Input):
    document_id: uuid.UUID
    use_llm: bool = False


class ExtractOut(BaseModel):
    entities: list[EntityOut]
    message: str


class AssessmentIn(Input):
    patient_id: uuid.UUID


class ReviewIn(Input):
    decision: Literal["agreed", "disagreed", "needs_information"]
    note: str | None = Field(None, max_length=2000)


class ModelBrief(Orm):
    id: uuid.UUID
    version: str
    algorithm: str
    outcome: str
    thresholds: dict


class EvidenceOut(Orm):
    label: str
    source_type: str
    source_ids: list[str]
    document_id: uuid.UUID | None
    start_char: int | None
    end_char: int | None
    title: str
    excerpt: str
    recorded_at: datetime | None


class SummaryOut(Orm):
    id: uuid.UUID
    status: str
    provider: str | None
    model: str | None
    config: dict
    output: dict | None
    error: str | None
    created_at: datetime


class AssessmentRow(BaseModel):
    encounter_id: uuid.UUID | None
    open_encounter: bool
    id: uuid.UUID
    patient_id: uuid.UUID
    index_time: datetime
    created_at: datetime
    origin: str
    probability: float
    category: str
    interval_low: float
    interval_high: float
    data_completeness: float
    news2_total: int | None
    review_priority: str
    review_status: str
    model_version: str
    created_by: str | None


class AssessmentDetail(AssessmentRow):
    patient_name: str
    mrn: str
    news2: dict | None
    priority_reasons: list[str]
    missing_information: list[str]
    uncertainty_notes: list[str]
    contributions: list[dict]
    contribution_unit: str
    base_value: float
    model: ModelBrief
    evidence: list[EvidenceOut]
    summary: SummaryOut | None
    reviewed_by: str | None
    reviewed_at: datetime | None
    review_note: str | None


class AskIn(Input):
    patient_id: uuid.UUID
    question: str = Field(min_length=3, max_length=500)


class SummarizeIn(Input):
    patient_id: uuid.UUID
    assessment_id: uuid.UUID | None = None


class TrainIn(Input):
    n_patients: int = Field(6000, ge=2000, le=12000)


class JobOut(Orm):
    id: uuid.UUID
    status: str
    n_patients: int
    model_version_id: uuid.UUID | None
    error: str | None
    created_at: datetime
    finished_at: datetime | None


class ModelOut(ModelBrief):
    is_active: bool
    created_at: datetime
    roc_auc: float
    pr_auc: float


class AuditOut(BaseModel):
    id: uuid.UUID
    created_at: datetime
    actor: str | None
    action: str
    resource_type: str
    resource_id: str | None
    outcome: str
    request_id: str | None
    patient_mrn: str | None
    detail: dict


class AssessmentEvent(BaseModel):
    at: datetime
    action: str
    actor: str | None
    decision: str | None = None
