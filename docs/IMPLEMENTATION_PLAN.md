# Technical implementation plan

Research prototype for clinical decision support. All data is synthetic. Not a medical device, not clinically
validated, and no regulatory compliance is claimed.

## Prediction task

> Given a hospital encounter and an index time, estimate the probability of an **unplanned ICU transfer within the
> next 48 hours**.

One outcome, one label. Mortality, readmission and so on are deliberately *not* merged into it.

## Component boundaries

| Component | Responsibility | May produce a number? |
|---|---|---|
| Predictive model (`app/ml`) | Calibrated probability, SHAP contributions, bootstrap interval | Yes, the only source of risk probability |
| NEWS2 (`app/ml/news2.py`) | Published bedside score, shown beside the model as an independent reference | Yes, rule-based and separate |
| Extraction (`app/ai/extraction.py`) | Entities with exact character spans; clinician confirms before anything enters the record | No |
| Retrieval (`app/rag`) | Patient-scoped evidence passages with stable references | No |
| LLM (`app/ai`) | Explain and summarise from retrieved evidence, schema-validated, citation-checked | **No** |
| Aggregation (`app/services/assessments.py`) | Transparent rules turning category + NEWS2 + completeness into a review priority | No new probability |
| Review workflow | Clinician agrees, disagrees or requests information; audited | No |

## Key decisions

| Decision | Why |
|---|---|
| Synthetic cohort generated in-repo | MIMIC-IV needs credentialed access. A simulator is reproducible and safe to share |
| Demo patients come from a separate seed and never enter training | Predictions on screen are genuinely out of sample |
| One `build_features()` for training and serving | Removes training/serving skew by construction |
| Split by patient, calibrate on validation, touch test once | Prevents leakage and optimistic metrics |
| Embeddings in PostgreSQL, FAISS index built per patient | An index never contains two patients, so isolation is structural rather than a filter |
| Statement-level citations and numeric grounding | Unsupported statements are withheld, not merely flagged |
| Provider chain: OpenAI, Anthropic, Ollama, Hugging Face, offline | Offline extractive mode always works, and its use is always disclosed |
| Refresh token in an httpOnly cookie, access token in memory | Limits token theft through XSS |

## Phases

1. Architecture and plan
2. Database, migrations, authentication, RBAC, audit
3. Design system and dashboard
4. Patient registry, workspace, documents
5. Synthetic cohort, training pipeline, evaluation
6. Extraction, RAG, LLM providers
7. Assessment orchestration and review
8. Analytics and PDF reports
9. Security and test suites
10. Docker, documentation, end-to-end verification

The ML and API phases are built before the screens so that the frontend never needs placeholder data.
