"""One-shot setup: migrate, make sure a usable model is active, seed. Safe to run repeatedly."""

import logging

from alembic import command
from alembic.config import Config
from sqlalchemy import select

from app import seed
from app.core.config import REPO_ROOT, get_settings
from app.core.db import SessionLocal
from app.core.errors import AppError
from app.core.logging import configure_logging
from app.ml import registry
from app.ml.train import train
from app.models import ModelVersion

log = logging.getLogger(__name__)


def ensure_model() -> None:
    with SessionLocal() as db:
        row = db.scalar(select(ModelVersion).where(ModelVersion.is_active))
        if row:
            try:
                registry.load(row)
                return
            except AppError as exc:
                log.warning("active model unusable: %s", exc.message)
        trained = sorted((get_settings().models_dir / "trained").glob("*/metadata.json"))
        directory = trained[-1].parent if trained else train()[0]
        registry.register(db, directory)
        db.commit()
        log.info("activated model %s", directory.name)


def main() -> None:
    configure_logging()
    command.upgrade(Config(REPO_ROOT / "backend" / "alembic.ini"), "head")
    configure_logging()
    ensure_model()
    seed.run()


if __name__ == "__main__":
    main()
