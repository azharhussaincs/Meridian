import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)


def at_threshold(y: np.ndarray, p: np.ndarray, threshold: float) -> dict:
    pred = p >= threshold
    tn, fp, fn, tp = (int(v) for v in confusion_matrix(y, pred, labels=[0, 1]).ravel())
    return {
        "threshold": float(threshold),
        "accuracy": float(accuracy_score(y, pred)),
        "precision": float(precision_score(y, pred, zero_division=0)),
        "recall": float(recall_score(y, pred, zero_division=0)),
        "specificity": tn / (tn + fp) if tn + fp else None,
        "f1": float(f1_score(y, pred, zero_division=0)),
        "confusion_matrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
        "flagged_fraction": float(pred.mean()),
    }


def calibration(y: np.ndarray, p: np.ndarray, bins: int = 10) -> dict:
    edges = np.unique(np.quantile(p, np.linspace(0, 1, bins + 1)))
    which = np.clip(np.searchsorted(edges, p, side="right") - 1, 0, len(edges) - 2)
    curve = [
        {"predicted": float(p[m].mean()), "observed": float(y[m].mean()), "n": int(m.sum())}
        for b in range(len(edges) - 1)
        if (m := which == b).any()
    ]
    logit = np.log(np.clip(p, 1e-6, 1 - 1e-6) / (1 - np.clip(p, 1e-6, 1 - 1e-6))).reshape(-1, 1)
    fit = LogisticRegression(C=1e6).fit(logit, y)
    return {
        "brier": float(brier_score_loss(y, p)),
        "brier_of_constant_prediction": float(y.mean() * (1 - y.mean())),
        "expected_calibration_error": sum(c["n"] * abs(c["predicted"] - c["observed"]) for c in curve)
        / len(y),
        "slope": float(fit.coef_[0, 0]),
        "intercept": float(fit.intercept_[0]),
        "curve": curve,
    }


def bootstrap_ci(y: np.ndarray, p: np.ndarray, groups: np.ndarray, seed: int, n: int = 300) -> dict:
    """95% intervals, resampling patients rather than rows."""
    rng = np.random.default_rng(seed)
    unique, inverse = np.unique(groups, return_inverse=True)
    rows = np.split(np.argsort(inverse, kind="stable"), np.cumsum(np.bincount(inverse))[:-1])
    roc, pr = [], []
    for _ in range(n):
        take = np.concatenate([rows[i] for i in rng.integers(0, len(unique), len(unique))])
        if 0 < y[take].sum() < len(take):
            roc.append(roc_auc_score(y[take], p[take]))
            pr.append(average_precision_score(y[take], p[take]))
    return {
        k: [float(v) for v in np.percentile(d, [2.5, 97.5])] for k, d in (("roc_auc", roc), ("pr_auc", pr))
    }


def _thin(x: np.ndarray, y: np.ndarray, n: int = 80) -> list[dict]:
    idx = np.unique(np.linspace(0, len(x) - 1, n).astype(int))
    return [{"x": float(x[i]), "y": float(y[i])} for i in idx]


def evaluate(y: np.ndarray, p: np.ndarray, groups: np.ndarray, thresholds: dict, seed: int) -> dict:
    fpr, tpr, _ = roc_curve(y, p)
    precision, recall, _ = precision_recall_curve(y, p)
    return {
        "n_encounters": len(y),
        "n_patients": len(np.unique(groups)),
        "n_events": int(y.sum()),
        "prevalence": float(y.mean()),
        "roc_auc": float(roc_auc_score(y, p)),
        "pr_auc": float(average_precision_score(y, p)),
        "ci95": bootstrap_ci(y, p, groups, seed),
        "at_moderate_threshold": at_threshold(y, p, thresholds["moderate"]),
        "at_high_threshold": at_threshold(y, p, thresholds["high"]),
        "calibration": calibration(y, p),
        "roc_curve": _thin(fpr, tpr),
        "pr_curve": _thin(recall[::-1], precision[::-1]),
    }


def subgroups(frame: pd.DataFrame, y: np.ndarray, p: np.ndarray, threshold: float) -> list[dict]:
    age = frame["age"].to_numpy()
    male = frame["sex_male"].to_numpy() == 1
    masks = {
        ("Sex", "Female"): ~male, ("Sex", "Male"): male,
        ("Age", "Under 50"): age < 50, ("Age", "50-69"): (age >= 50) & (age < 70), ("Age", "70 and over"): age >= 70,
        ("Condition", "Chronic kidney disease"): frame["chronic_kidney_disease"].to_numpy() == 1,
        ("Condition", "COPD"): frame["copd"].to_numpy() == 1,
        ("Condition", "Diabetes"): frame["diabetes"].to_numpy() == 1,
    }  # fmt: skip
    result = []
    for (group, name), m in masks.items():
        events = int(y[m].sum())
        reliable = events >= 10 and m.sum() - events >= 10
        t = at_threshold(y[m], p[m], threshold) if m.any() else None
        result.append({
            "group": group, "name": name, "n": int(m.sum()), "events": events, "reliable": bool(reliable),
            "roc_auc": float(roc_auc_score(y[m], p[m])) if reliable else None,
            "pr_auc": float(average_precision_score(y[m], p[m])) if reliable else None,
            "recall": t["recall"] if reliable else None, "precision": t["precision"] if reliable else None,
            "mean_predicted": float(p[m].mean()) if m.any() else None,
            "observed_rate": float(y[m].mean()) if m.any() else None,
        })  # fmt: skip
    return result
