"""Candidate models and the wrapper that is serialized."""

from dataclasses import dataclass

import numpy as np
import pandas as pd
import shap
from scipy.special import expit
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

from app.ml.features import FEATURES


def candidates(seed: int) -> dict[str, tuple[Pipeline, dict]]:
    """Class imbalance is handled by threshold choice, not resampling, so probabilities stay calibratable."""

    def impute() -> SimpleImputer:
        return SimpleImputer(strategy="median", keep_empty_features=True)

    return {
        "logistic_regression": (
            Pipeline([
                ("impute", impute()), ("scale", StandardScaler()),
                ("model", LogisticRegression(max_iter=2000, random_state=seed)),
            ]),
            {"model__C": [0.003, 0.01, 0.03, 0.1, 0.3, 1.0]},
        ),
        "random_forest": (
            Pipeline([
                ("impute", impute()),
                ("model", RandomForestClassifier(n_estimators=250, random_state=seed, n_jobs=1)),
            ]),
            {
                "model__max_depth": [6, 10, None], "model__min_samples_leaf": [5, 15, 30],
                "model__max_features": ["sqrt", 0.4],
            },
        ),
        "gradient_boosting": (
            Pipeline([("model", HistGradientBoostingClassifier(random_state=seed, early_stopping=False))]),
            {
                "model__learning_rate": [0.03, 0.06], "model__max_iter": [80, 150, 250],
                "model__max_leaf_nodes": [5, 9, 15], "model__l2_regularization": [1.0, 10.0],
                "model__min_samples_leaf": [20, 50],
            },
        ),
        "xgboost": (
            Pipeline([("model", XGBClassifier(random_state=seed, n_jobs=1, eval_metric="logloss"))]),
            {
                "model__learning_rate": [0.03, 0.06], "model__n_estimators": [100, 200, 350],
                "model__max_depth": [2, 3, 4], "model__subsample": [0.7, 1.0],
                "model__min_child_weight": [3, 10], "model__reg_lambda": [1.0, 10.0],
            },
        ),
    }  # fmt: skip


def raw_score(pipe: Pipeline, x: pd.DataFrame) -> np.ndarray:
    p = np.clip(pipe.predict_proba(x)[:, 1], 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


@dataclass
class PlattScaler:
    slope: float
    intercept: float

    @classmethod
    def fit(cls, scores: np.ndarray, y: np.ndarray) -> "PlattScaler":
        lr = LogisticRegression(C=1e6).fit(scores.reshape(-1, 1), y)
        return cls(float(lr.coef_[0, 0]), float(lr.intercept_[0]))

    def __call__(self, scores: np.ndarray) -> np.ndarray:
        return expit(self.slope * scores + self.intercept)


@dataclass
class RiskModel:
    algorithm: str
    pipeline: Pipeline
    calibrator: PlattScaler
    ensemble: list[tuple[Pipeline, PlattScaler]]  # patient-level bootstrap refits
    training_ranges: dict[str, tuple[float, float]]
    background: pd.DataFrame

    def predict(self, x: pd.DataFrame) -> np.ndarray:
        return self.calibrator(raw_score(self.pipeline, x[FEATURES]))

    def interval(self, x: pd.DataFrame) -> tuple[float, float]:
        """10th-90th percentile across bootstrap refits: how much the estimate depends on the training sample."""
        draws = [float(cal(raw_score(p, x[FEATURES]))[0]) for p, cal in self.ensemble]
        point = float(self.predict(x)[0])
        low, high = np.percentile(draws, [10, 90])
        return min(float(low), point), max(float(high), point)

    def explain(self, x: pd.DataFrame) -> tuple[float, dict[str, float], str]:
        """SHAP values of the model before calibration. Calibration is monotonic, so directions are unchanged."""
        x = x[FEATURES]
        estimator = self.pipeline.named_steps["model"]
        unit = "log-odds"
        if self.algorithm == "logistic_regression":
            pre = self.pipeline[:-1]
            explainer = shap.LinearExplainer(estimator, pre.transform(self.background))
            values, base = explainer.shap_values(pre.transform(x)), explainer.expected_value
        elif self.algorithm == "random_forest":
            explainer = shap.TreeExplainer(estimator)
            values = explainer.shap_values(self.pipeline[:-1].transform(x))[..., 1]
            base, unit = explainer.expected_value[1], "probability"
        else:
            explainer = shap.TreeExplainer(estimator)
            values, base = explainer.shap_values(x), explainer.expected_value
        row = np.asarray(values).reshape(-1)
        base = float(np.asarray(base).reshape(-1)[-1])
        return base, dict(zip(FEATURES, map(float, row), strict=True)), unit
