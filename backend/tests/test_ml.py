from datetime import UTC, date, datetime, timedelta

import numpy as np
import pytest

from app.ml.features import FEATURES, Reading, RecordView, build_features
from app.ml.inference import categorize
from app.ml.news2 import news2
from app.ml.train import choose_thresholds, make_dataset, split

NOW = datetime(2026, 6, 1, 12, tzinfo=UTC)


def record(vitals=(), labs=(), codes=None):
    return RecordView(date(1956, 6, 2), "male", list(vitals), list(labs), codes or {}, [])


def test_future_and_missing_data():
    v = [
        Reading("heart_rate", 80, NOW - timedelta(hours=1), "a"),
        Reading("heart_rate", 150, NOW + timedelta(minutes=1), "b"),
    ]
    f = build_features(record(v), NOW)
    assert f.values["heart_rate"] == 80 and f.sources["heart_rate"] == ["a"]
    assert f.values["creatinine"] is None and "creatinine" in f.missing
    assert f.values["age"] == 69  # the birthday is tomorrow
    assert 0 < f.completeness < 1 and list(f.values) == FEATURES


@pytest.mark.parametrize(
    ("vitals", "total", "band"),
    [
        ((16, 97, 120, 70, 37.0, 0, 0), 0, "low"),
        ((25, 97, 120, 70, 37.0, 0, 0), 3, "low-medium"),
        ((22, 94, 105, 95, 38.5, 0, 0), 6, "medium"),
        ((25, 91, 90, 131, 35.0, 1, 1), 20, "high"),
        ((8, 96, 220, 40, 39.1, 0, 0), 11, "high"),
    ],
)  # fmt: skip
def test_news2_against_the_published_chart(vitals, total, band):
    keys = [
        "respiratory_rate",
        "spo2",
        "systolic_bp",
        "heart_rate",
        "temperature",
        "supplemental_oxygen",
        "altered_consciousness",
    ]
    score = news2(dict(zip(keys, vitals, strict=True)))
    assert (score["total"], score["band"]) == (total, band)
    assert news2({"heart_rate": 80}) is None


@pytest.fixture(scope="module")
def frame():
    return make_dataset(400, seed=5)


def test_dataset_is_reproducible_and_split_by_patient(frame):
    assert frame.equals(make_dataset(400, seed=5))
    parts = split(frame, 5)
    keys = [set(p["patient_key"]) for p in parts.values()]
    assert not keys[0] & keys[1] and not keys[0] & keys[2] and not keys[1] & keys[2]
    assert sum(map(len, parts.values())) == len(frame)


def test_outcome_is_not_a_feature(frame):
    assert not {"outcome", "icu_transfer", "patient_key"} & set(FEATURES)
    assert set(FEATURES) <= set(frame.columns)


def test_thresholds_are_ordered():
    rng = np.random.default_rng(0)
    y = rng.random(4000) < 0.1
    p = np.clip(0.1 + 0.15 * y + rng.normal(0, 0.08, 4000), 0.001, 0.999)
    t = choose_thresholds(y.astype(int), p)
    assert 0 < t["moderate"] < t["high"] < 1
    assert (p[y] >= t["moderate"]).mean() >= 0.8
    assert [categorize(v, t) for v in (0, t["moderate"], t["high"])] == ["low", "moderate", "high"]


def test_model_inference(db):
    import pandas as pd
    from scipy.special import logit

    from app.ml import registry

    row = registry.active_model(db)
    model = registry.load(row)
    x = make_dataset(60, seed=9)[FEATURES].iloc[[0]].astype(float)
    p = float(model.predict(x)[0])
    low, high = model.interval(x)
    assert 0 < low <= p <= high < 1 and p == float(model.predict(x)[0])
    base, shap_values, unit = model.explain(x)
    raw = float(logit(model.pipeline.predict_proba(x)[0, 1]))
    if unit == "log-odds":  # contributions must add up to the model's own output
        assert base + sum(shap_values.values()) == pytest.approx(raw, abs=1e-3)
    assert 0 < float(model.predict(pd.DataFrame([dict.fromkeys(FEATURES, np.nan)]))[0]) < 1


def test_tampered_model_file_is_not_loaded(db, tmp_path):
    from app.core.errors import AppError
    from app.ml import registry

    bad = tmp_path / "model.joblib"
    bad.write_bytes(b"tampered")
    with pytest.raises(AppError, match="integrity"):
        registry._load(str(bad), registry.active_model(db).artifact_sha256)


def test_model_quality_floor(db):
    """Guards against a broken pipeline. It is not a clinical performance target."""
    from app.ml import registry

    m = registry.active_model(db).metrics
    assert m["roc_auc"] > 0.75 and m["calibration"]["expected_calibration_error"] < 0.06
    assert m["pr_auc"] > 2 * m["prevalence"]


def test_training_job_registers_without_activating(login, monkeypatch, tmp_path):
    """The queue and registry are real; the long tuning run is replaced by the already trained model."""
    import json
    import shutil

    from app.core.config import get_settings
    from app.ml import train as module

    trained = get_settings().models_dir / "trained"
    source = sorted(trained.glob("*/metadata.json"))[-1].parent
    copy = tmp_path / "v-test"
    shutil.copytree(source, copy)
    meta = json.loads((copy / "metadata.json").read_text()) | {"version": "v-test"}
    (copy / "metadata.json").write_text(json.dumps(meta))
    monkeypatch.setattr(module, "train", lambda n, seed: (copy, meta))
    c = login("admin")
    assert c.post("/api/v1/models/train", json={"n_patients": 50}).status_code == 422
    active = next(m["id"] for m in c.get("/api/v1/models").json() if m["is_active"])
    assert c.post("/api/v1/models/train", json={"n_patients": 2000}).status_code == 202
    assert c.get("/api/v1/models/jobs/latest").json()["status"] == "succeeded"
    models = {m["version"]: m for m in c.get("/api/v1/models").json()}
    assert (
        not models["v-test"]["is_active"]
        and next(m["id"] for m in models.values() if m["is_active"]) == active
    )
