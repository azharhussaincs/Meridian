from enum import StrEnum


class Perm(StrEnum):
    PATIENTS_READ = "patients:read"
    PATIENTS_READ_ALL = "patients:read_all"
    PATIENTS_WRITE = "patients:write"
    RECORDS_UPLOAD = "records:upload"
    ASSESSMENTS_RUN = "assessments:run"
    ASSESSMENTS_REVIEW = "assessments:review"
    AI_USE = "ai:use"
    ANALYTICS_READ = "analytics:read"
    MODELS_READ = "models:read"
    MODELS_TRAIN = "models:train"
    USERS_MANAGE = "users:manage"
    AUDIT_READ = "audit:read"


ROLES: dict[str, tuple[str, set[Perm]]] = {
    "admin": ("Platform administrator with access to all records", set(Perm)),
    "clinician": (
        "Physician with access to patients on their care team list",
        {
            Perm.PATIENTS_READ, Perm.PATIENTS_WRITE, Perm.RECORDS_UPLOAD, Perm.ASSESSMENTS_RUN,
            Perm.ASSESSMENTS_REVIEW, Perm.AI_USE, Perm.ANALYTICS_READ, Perm.MODELS_READ,
        },
    ),
    "nurse": (
        "Nurse with access to patients on their care team list; cannot sign off assessments",
        {Perm.PATIENTS_READ, Perm.RECORDS_UPLOAD, Perm.ASSESSMENTS_RUN, Perm.AI_USE},
    ),
    "analyst": (
        "Aggregate analytics and model performance only; no patient-level access",
        {Perm.ANALYTICS_READ, Perm.MODELS_READ},
    ),
}  # fmt: skip
