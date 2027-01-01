# Model card: ICU transfer within 48 hours

Version `v20261231-044527`, logistic regression with Platt calibration. The app's Model Intelligence page always shows the
figures of the version in use; these were copied from `models/evaluation/v20261231-044527.json`.

## Read this first

**The training data is simulated.** Performance here describes how well the model recovers rules written into
`backend/app/ml/synthetic.py`. It says nothing about real patients. The simulator's outcome settings were adjusted once
during development, because the first version produced hardly any seriously ill patients. That changes how hard the task is,
and so changes the figures below.

## Data

6,000 simulated patients, 9,459 encounters, seed 20260101. Split by patient: 60% training, 20% validation, 20% test.
Demonstration patients use another seed and are never trained on. Inputs: age, sex, vital signs, 24-hour changes, blood
results and long-term conditions. Missing values are filled inside the model and reported to the user.

## Test results

1,898 encounters from 1,200 patients; 160 transfers (8.4%).

| Measure | Model | NEWS2 on the same encounters |
|---|---|---|
| ROC AUC | 0.842 (95% interval 0.807 to 0.873) | 0.806 |
| PR AUC | 0.430 (95% interval 0.349 to 0.507) | 0.356 |

| Threshold | Recall | Precision | Specificity | Flagged |
|---|---|---|---|---|
| Moderate, 5.6% | 0.90 | 0.16 | 0.56 | 48% |
| High, 14.6% | 0.63 | 0.34 | 0.88 | 16% |

At the high threshold about two of three flagged patients were not transferred, and 37% of transfers were missed. Accuracy
at that threshold is 0.86, but always predicting "no transfer" would score 0.92, so accuracy is not a useful guide here.
Thresholds were set on validation data (moderate: recall of at least 80%; high: precision of at least 35%, which came out
at 34% on test data). They are engineering defaults, not clinically agreed.

Subgroups: ROC AUC was between 0.83 and 0.86 across sex, age band, kidney disease and COPD, and lower for diabetes (0.78,
50 transfers). Ethnicity is not simulated, so fairness across ethnic groups has not been examined.

## Choice of model

Logistic regression, random forest, gradient boosting and XGBoost were tuned with 4-fold patient-grouped
cross-validation. Their PR AUC was between 0.392 and 0.402, with standard errors of 0.008 to 0.019. The simplest model
within one standard error of the best was chosen.

## Limits

- No real data, no external validation, no clinical evaluation.
- SHAP contributions are associations learned from the simulator, not causes or treatment targets.
- The range shown covers model refitting only. It leaves out differences between hospitals, measurement error and change
  over time.
- Performance on real patients should be assumed unknown. Using real data would need governance approval, a new training
  run and prospective evaluation.
