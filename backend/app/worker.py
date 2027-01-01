import logging
import uuid

from celery import Celery
from celery.signals import setup_logging, worker_process_init

from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.core.errors import AppError, report_error
from app.core.logging import configure_logging
from app.models import LLMSummary, Patient, TrainingJob, utcnow

log = logging.getLogger(__name__)
settings = get_settings()
celery = Celery("clinical-risk", broker=settings.redis_url)
celery.conf.update(
    task_always_eager=settings.tasks_eager, task_acks_late=True, worker_prefetch_multiplier=1, task_ignore_result=True,
    task_time_limit=1800, broker_connection_retry_on_startup=True, broker_transport_options={"visibility_timeout": 3600},
    redis_socket_connect_timeout=3,
)  # fmt: skip


@setup_logging.connect
def _logging(**_: object) -> None:
    configure_logging()


@worker_process_init.connect
def _fresh_connections(**_: object) -> None:
    engine.dispose(close=False)  # connections must not be shared across a fork


def enqueue(task, *args: object) -> None:
    try:
        task.apply_async(args=[str(a) for a in args], retry=False)
    except Exception as exc:
        log.error("could not queue task", extra={"error_type": type(exc).__name__, "task": task.name})
        raise AppError(
            503, "queue_unavailable", "Background processing is unavailable. Please try again shortly."
        ) from exc


@celery.task(name="process_document")
def process_document(document_id: str) -> None:
    from app.services.documents import process

    with SessionLocal() as db:
        process(db, uuid.UUID(document_id))


@celery.task(name="generate_summary")
def generate_summary(summary_id: str) -> None:
    from sqlalchemy import select, update

    from app.ai.providers import progress
    from app.services.summaries import generate

    class Cancelled(Exception):
        pass

    key = uuid.UUID(summary_id)
    metrics = {}

    def publish(values: dict) -> None:
        metrics.update(values)
        # Release the row between updates, so cancellation does not wait for the model.
        with SessionLocal() as writer:
            found = writer.scalar(
                update(LLMSummary)
                .where(LLMSummary.id == key, LLMSummary.status == "running")
                .values(config=original | metrics)
                .returning(LLMSummary.id)
            )
            if not found:
                raise Cancelled
            writer.commit()

    with SessionLocal() as db:
        row = db.get(LLMSummary, key, with_for_update=True)
        if not row or row.status not in ("queued", "running"):
            return
        original = row.config or {}
        row.status = "running"
        db.commit()
        token = progress.set(publish)
        try:
            patient = db.get(Patient, row.patient_id)
            db.commit()  # SessionLocal keeps loaded values. Release read locks before streaming.
            with db.no_autoflush:
                generate(db, row, patient)
                if (
                    db.scalar(select(LLMSummary.status).where(LLMSummary.id == key).with_for_update())
                    != "running"
                ):
                    raise Cancelled
            row.config = (
                row.config
                | metrics
                | {"elapsed_ms": round((utcnow() - row.created_at).total_seconds() * 1000)}
            )
            row.status = "ready"
            db.commit()
        except Cancelled:
            db.rollback()
        except Exception as exc:
            db.rollback()
            row = db.get(LLMSummary, key, with_for_update=True, populate_existing=True)
            if row and row.status == "running":
                row.status, row.error = "failed", "The summary could not be generated"
                db.commit()
            log.error("summary failed", exc_info=exc, extra={"error_type": type(exc).__name__})
            report_error(exc)
        finally:
            progress.reset(token)


@celery.task(name="train_model")
def train_model(job_id: str) -> None:
    import secrets

    from app.ml.registry import register
    from app.ml.train import train

    with SessionLocal() as db:
        job = db.get(TrainingJob, uuid.UUID(job_id))
        if not job or job.status in ("succeeded", "failed"):
            return
        job.status = "running"
        db.commit()
        try:
            directory, _ = train(job.n_patients, seed=secrets.randbelow(2**31))
            # A new model is registered but not activated: switching the live model is a separate decision.
            job.model_version_id = register(db, directory, activate=False).id
            job.status = "succeeded"
        except Exception as exc:
            db.rollback()
            job = db.get(TrainingJob, uuid.UUID(job_id))
            job.status, job.error = "failed", "Training did not complete. See the worker log."
            log.error("training failed", exc_info=exc, extra={"error_type": type(exc).__name__})
            report_error(exc)
        job.finished_at = utcnow()
        db.commit()
