import hashlib
import json
from functools import lru_cache
from pathlib import Path

import joblib
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError
from app.ml.features import FEATURES
from app.ml.pipeline import RiskModel
from app.models import ModelVersion


def register(db: Session, directory: Path, *, activate: bool = True) -> ModelVersion:
    meta = json.loads((directory / "metadata.json").read_text())
    row = db.scalar(select(ModelVersion).where(ModelVersion.version == meta["version"]))
    if not row:
        row = ModelVersion(
            version=meta["version"], algorithm=meta["algorithm"], outcome=meta["outcome"],
            artifact_path=f"trained/{directory.name}/model.joblib", artifact_sha256=meta["sha256"],
            feature_names=meta["features"], thresholds=meta["thresholds"], metrics=meta["metrics"],
            training_data=meta["training_data"],
        )  # fmt: skip
        db.add(row)
    if activate:
        db.execute(update(ModelVersion).where(ModelVersion.is_active).values(is_active=False))
        db.flush()
        row.is_active = True
    db.flush()
    return row


def active_model(db: Session) -> ModelVersion:
    row = db.scalar(select(ModelVersion).where(ModelVersion.is_active))
    if not row:
        raise AppError(
            503, "no_model", "No trained model is active. Train a model before running assessments."
        )
    return row


def load(version: ModelVersion) -> RiskModel:
    if version.feature_names != FEATURES:
        raise AppError(
            503, "model_incompatible", "The active model was trained on a different feature set. Retrain it."
        )
    return _load(str(get_settings().models_dir / version.artifact_path), version.artifact_sha256)


@lru_cache(maxsize=2)
def _load(path: str, sha256: str) -> RiskModel:
    """Unpickling runs code, so the file must match the hash recorded at training time before it is opened."""
    try:
        data = Path(path).read_bytes()
    except OSError as exc:
        raise AppError(
            503, "model_missing", "The active model's file is missing. Retrain the model."
        ) from exc
    if hashlib.sha256(data).hexdigest() != sha256:
        raise AppError(503, "model_integrity", "The active model's file failed its integrity check")
    return joblib.load(path)
