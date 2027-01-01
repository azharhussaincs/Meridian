"""Training pipeline: generate, validate, split by patient, tune, select, calibrate, test once, serialize.

Usage: python -m app.ml.train [--patients 6000] [--seed 20260101] [--no-register]
"""

import argparse
import hashlib
import json
import logging
import os
import platform
from datetime import UTC, datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.base import clone
from sklearn.metrics import average_precision_score, precision_recall_curve, roc_auc_score
from sklearn.model_selection import GroupShuffleSplit, RandomizedSearchCV, StratifiedGroupKFold

from app.core.config import REPO_ROOT, get_settings
from app.ml import evaluation
from app.ml.features import FEATURES, LABS, OUTCOME, VITALS, build_features
from app.ml.news2 import news2
from app.ml.pipeline import PlattScaler, RiskModel, candidates, raw_score
from app.ml.synthetic import training_cohort

log = logging.getLogger(__name__)
REFERENCE_TIME = datetime(2026, 1, 1, tzinfo=UTC)  # fixed, so the cohort is reproducible
JOBS = max(1, min(6, (os.cpu_count() or 2) // 2))
BOOTSTRAPS = 20


def make_dataset(n_patients: int, seed: int) -> pd.DataFrame:
    rows = []
    for patient in training_cohort(n_patients, seed, REFERENCE_TIME):
        for i, enc in enumerate(patient.encounters):
            values = build_features(patient.view(i), enc.index_time).values
            rows.append({"patient_key": patient.key, "scenario": enc.scenario, **values, "label": enc.label})
    frame = pd.DataFrame(rows)
    frame[FEATURES] = frame[FEATURES].astype(float)
    return frame


def validate(frame: pd.DataFrame) -> dict:
    """Stops training on malformed data and reports what was checked."""
    problems = []
    if missing := set(FEATURES + ["label", "patient_key"]) - set(frame.columns):
        problems.append(f"missing columns: {sorted(missing)}")
    if not set(frame["label"].unique()) == {0, 1}:
        problems.append("label must contain both 0 and 1 and nothing else")
    if frame["patient_key"].isna().any():
        problems.append("rows without a patient key")
    for name, spec in (VITALS | LABS).items():
        if name in frame and not frame[name].dropna().between(spec.minimum, spec.maximum).all():
            problems.append(f"{name} outside its plausible range")
    if problems:
        raise ValueError("; ".join(problems))
    return {
        "rows": len(frame),
        "patients": int(frame["patient_key"].nunique()),
        "duplicate_rows": int(frame.duplicated().sum()),
        "missing_fraction": {
            f: round(float(frame[f].isna().mean()), 4) for f in FEATURES if frame[f].isna().any()
        },
    }


def split(frame: pd.DataFrame, seed: int) -> dict[str, pd.DataFrame]:
    groups = frame["patient_key"]
    rest, test = next(GroupShuffleSplit(1, test_size=0.2, random_state=seed).split(frame, groups=groups))
    remaining = frame.iloc[rest]
    train, val = next(
        GroupShuffleSplit(1, test_size=0.25, random_state=seed).split(
            remaining, groups=remaining["patient_key"]
        )
    )
    parts = {"train": remaining.iloc[train], "validation": remaining.iloc[val], "test": frame.iloc[test]}
    keys = [set(p["patient_key"]) for p in parts.values()]
    if keys[0] & keys[1] or keys[0] & keys[2] or keys[1] & keys[2]:
        raise RuntimeError("patient leakage between splits")
    return {k: v.reset_index(drop=True) for k, v in parts.items()}


def choose_thresholds(y: np.ndarray, p: np.ndarray) -> dict:
    """Set on validation data only. Moderate catches 80% of events; high is where precision reaches 35%."""
    precision, recall, cuts = precision_recall_curve(y, p)
    moderate = float(cuts[np.where(recall[:-1] >= 0.80)[0][-1]])
    eligible = np.where((precision[:-1] >= 0.35) & (recall[:-1] >= 0.15) & (cuts > moderate))[0]
    high = float(cuts[eligible[0]]) if len(eligible) else float(max(np.quantile(p, 0.95), moderate * 1.5))
    return {
        "moderate": moderate, "high": high,
        "rationale": "Chosen on validation data: moderate keeps recall at or above 80%; high is the lowest cut-off "
        "with precision at or above 35%. These are engineering defaults, not clinically agreed thresholds.",
    }  # fmt: skip


def train(n_patients: int = 6000, seed: int = 20260101) -> tuple[Path, dict]:
    started = datetime.now(UTC)
    settings = get_settings()
    frame = make_dataset(n_patients, seed)
    checks = validate(frame)
    parts = split(frame, seed)
    settings.data_dir.joinpath("processed").mkdir(parents=True, exist_ok=True)
    for name, part in parts.items():
        part.to_csv(settings.data_dir / "processed" / f"{name}.csv", index=False)
    tr, va, te = parts["train"], parts["validation"], parts["test"]
    y_tr, y_va, y_te = (d["label"].to_numpy() for d in (tr, va, te))
    log.info("dataset ready: %s rows, prevalence %.3f", len(frame), frame["label"].mean())

    comparison, fitted = [], {}
    folds = list(StratifiedGroupKFold(4, shuffle=True, random_state=seed).split(tr, y_tr, tr["patient_key"]))
    for name, (pipe, grid) in candidates(seed).items():
        size = int(np.prod([len(v) for v in grid.values()]))
        search = RandomizedSearchCV(
            pipe,
            grid,
            n_iter=min(8, size),
            scoring="average_precision",
            cv=folds,
            n_jobs=JOBS,
            random_state=seed,
        ).fit(tr[FEATURES], y_tr)
        scores = raw_score(search.best_estimator_, va[FEATURES])
        fitted[name] = search.best_estimator_
        comparison.append({
            "algorithm": name, "cv_pr_auc": float(search.best_score_),
            "cv_standard_error": float(search.cv_results_["std_test_score"][search.best_index_] / np.sqrt(len(folds))),
            "validation_pr_auc": float(average_precision_score(y_va, scores)),
            "validation_roc_auc": float(roc_auc_score(y_va, scores)),
            "params": {k.removeprefix("model__"): v for k, v in search.best_params_.items()},
        })  # fmt: skip
        log.info("tuned %s: cv PR-AUC %.3f", name, search.best_score_)

    # One-standard-error rule: the simplest algorithm statistically level with the best cross-validated score.
    # `candidates` is ordered from simplest to most complex. Validation data stays free for calibration.
    top = max(comparison, key=lambda c: c["cv_pr_auc"])
    floor = top["cv_pr_auc"] - top["cv_standard_error"]
    best = next(c["algorithm"] for c in comparison if c["cv_pr_auc"] >= floor)
    pipeline = fitted[best]
    calibrator = PlattScaler.fit(raw_score(pipeline, va[FEATURES]), y_va)

    rng = np.random.default_rng(seed)
    by_patient = {k: g.to_numpy() for k, g in tr.groupby("patient_key").groups.items()}
    keys = list(by_patient)

    def refit(indices: np.ndarray) -> tuple:
        pipe = clone(pipeline).fit(tr.iloc[indices][FEATURES], y_tr[indices])
        return pipe, PlattScaler.fit(raw_score(pipe, va[FEATURES]), y_va)

    draws = [
        np.concatenate([by_patient[keys[i]] for i in rng.integers(0, len(keys), len(keys))])
        for _ in range(BOOTSTRAPS)
    ]
    ensemble = joblib.Parallel(JOBS, prefer="threads")(joblib.delayed(refit)(d) for d in draws)

    ranges = {f: (float(tr[f].min()), float(tr[f].max())) for f in FEATURES}
    model = RiskModel(
        best, pipeline, calibrator, ensemble, ranges, tr[FEATURES].sample(100, random_state=seed)
    )
    thresholds = choose_thresholds(y_va, model.predict(va))

    # The test split is used only from here on.
    p_te = model.predict(te)
    metrics = evaluation.evaluate(y_te, p_te, te["patient_key"].to_numpy(), thresholds, seed)
    metrics["subgroups"] = evaluation.subgroups(te, y_te, p_te, thresholds["moderate"])
    metrics["model_comparison"] = comparison
    metrics["news2_reference"] = _news2_reference(te, y_te, p_te)
    metrics["global_importance"] = _importance(model, te)

    version = started.strftime("v%Y%m%d-%H%M%S")
    directory = settings.models_dir / "trained" / version
    directory.mkdir(parents=True)
    artifact = directory / "model.joblib"
    joblib.dump(model, artifact, compress=3)
    metadata = {
        "version": version, "algorithm": best, "outcome": OUTCOME, "features": FEATURES, "thresholds": thresholds,
        "sha256": hashlib.sha256(artifact.read_bytes()).hexdigest(),
        "training_data": {
            "source": "Synthetic cohort from app.ml.synthetic. Not real patients.", "seed": seed, "checks": checks,
            "splits": {
                k: {"encounters": len(v), "patients": int(v["patient_key"].nunique()), "events": int(v["label"].sum())}
                for k, v in parts.items()
            },
            "split_method": "Grouped by patient: 60% train, 20% validation, 20% test",
        },
        "metrics": metrics,
        "environment": {"python": platform.python_version(), "scikit_learn": sklearn.__version__},
        "duration_seconds": round((datetime.now(UTC) - started).total_seconds(), 1),
    }  # fmt: skip
    text = json.dumps(metadata, indent=2)
    (directory / "metadata.json").write_text(text)
    evaluation_dir = settings.models_dir / "evaluation"
    evaluation_dir.mkdir(parents=True, exist_ok=True)
    (evaluation_dir / f"{version}.json").write_text(text)
    _track(metadata, directory)
    return directory, metadata


def _news2_reference(te: pd.DataFrame, y: np.ndarray, p: np.ndarray) -> dict:
    """The model against NEWS2 on the same rows. Rows without a full set of vital signs are excluded for both."""
    records = te[FEATURES].astype(object).where(te[FEATURES].notna(), None).to_dict("records")
    totals = [(i, s["total"]) for i, r in enumerate(records) if (s := news2(r))]
    idx = np.array([i for i, _ in totals])
    scores = np.array([s for _, s in totals])
    return {
        "n": len(idx),
        "news2_roc_auc": float(roc_auc_score(y[idx], scores)),
        "news2_pr_auc": float(average_precision_score(y[idx], scores)),
        "model_roc_auc": float(roc_auc_score(y[idx], p[idx])),
        "model_pr_auc": float(average_precision_score(y[idx], p[idx])),
    }


def _importance(model: RiskModel, te: pd.DataFrame) -> list[dict]:
    sample = te[FEATURES].head(150)
    values = [model.explain(sample.iloc[[i]])[1] for i in range(len(sample))]
    mean = pd.DataFrame(values).abs().mean().sort_values(ascending=False)
    return [{"feature": k, "mean_abs_shap": float(v)} for k, v in mean.items()]


def _track(metadata: dict, directory: Path) -> None:
    """Experiment tracking must never lose a finished model, so failures are logged and training continues."""
    try:
        import mlflow

        store = get_settings().models_dir / "mlruns"
        store.mkdir(parents=True, exist_ok=True)
        os.environ.setdefault("MLFLOW_ALLOW_FILE_STORE", "true")
        mlflow.set_tracking_uri(store.as_uri())
        mlflow.set_experiment("icu-transfer-48h")
        best = next(
            c for c in metadata["metrics"]["model_comparison"] if c["algorithm"] == metadata["algorithm"]
        )
        with mlflow.start_run(run_name=metadata["version"]):
            mlflow.log_params(
                {
                    "algorithm": metadata["algorithm"],
                    "seed": metadata["training_data"]["seed"],
                    **best["params"],
                }
            )
            m = metadata["metrics"]
            mlflow.log_metrics({
                "test_roc_auc": m["roc_auc"], "test_pr_auc": m["pr_auc"], "test_brier": m["calibration"]["brier"],
                "test_recall_moderate": m["at_moderate_threshold"]["recall"],
                "test_precision_high": m["at_high_threshold"]["precision"],
            })  # fmt: skip
            mlflow.log_artifact(str(directory / "metadata.json"))
    except Exception as exc:
        log.warning("MLflow tracking skipped: %s", exc, extra={"error_type": type(exc).__name__})


def main() -> None:
    from app.core.logging import configure_logging

    configure_logging()
    parser = argparse.ArgumentParser()
    parser.add_argument("--patients", type=int, default=6000)
    parser.add_argument("--seed", type=int, default=20260101)
    parser.add_argument(
        "--no-register", action="store_true", help="only write files; do not activate in the database"
    )
    args = parser.parse_args()
    directory, meta = train(args.patients, args.seed)
    if not args.no_register:
        from app.core.db import SessionLocal
        from app.ml.registry import register

        with SessionLocal() as db:
            register(db, directory)
            db.commit()
    m = meta["metrics"]
    print(json.dumps({
        "version": meta["version"], "algorithm": meta["algorithm"], "path": str(directory.relative_to(REPO_ROOT)),
        "test_roc_auc": round(m["roc_auc"], 3), "test_pr_auc": round(m["pr_auc"], 3),
        "prevalence": round(m["prevalence"], 3), "seconds": meta["duration_seconds"],
    }, indent=2))  # fmt: skip


if __name__ == "__main__":
    main()
