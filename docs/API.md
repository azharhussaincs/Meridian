# API

Generated from the code by `scripts/api_docs.py`. In development, <http://localhost:8010/docs> has full request and
response schemas and lets you try each call.

- All paths start with `/api/v1` except the health checks. Send `Authorization: Bearer <access token>` from
  `POST /auth/login`. Tokens last 15 minutes; `POST /auth/refresh` uses the cookie to issue another.
- Records outside the user's access return 404, exactly like records that do not exist. A missing permission returns 403.
- Errors look like `{"error": {"code", "message", "request_id", "details": [{"field", "message"}]}}`.
- `POST /ai/ask` and `POST /ai/summarize` may return `status: "queued"`. Poll `GET /ai/summaries/{id}` until it is
  `ready` or `failed`.

| Method | Path | Needs |
|---|---|---|
| POST | `/auth/login` | nothing |
| POST | `/auth/refresh` | nothing |
| POST | `/auth/logout` | sign-in |
| GET | `/auth/me` | sign-in |
| POST | `/auth/change-password` | sign-in |
| POST | `/auth/forgot-password` | nothing |
| POST | `/auth/reset-password` | nothing |
| GET | `/patients` | `patients:read` |
| GET | `/patients/diagnoses` | `patients:read` |
| GET | `/patients/clinicians` | `patients:read` |
| POST | `/patients` | `patients:read`, `patients:write` |
| GET | `/patients/{patient_id}` | `patients:read` |
| PUT | `/patients/{patient_id}` | `patients:read`, `patients:write` |
| POST | `/patients/{patient_id}/vitals` | `patients:read`, `records:upload` |
| POST | `/records/upload` | `patients:read`, `records:upload` |
| GET | `/records/{document_id}` | `patients:read` |
| GET | `/records/{document_id}/file` | `patients:read` |
| GET | `/patients/{patient_id}/records` | `patients:read` |
| POST | `/records/{document_id}/entities/{entity_id}/review` | `patients:read`, `patients:write` |
| POST | `/assessments` | `assessments:run`, `patients:read` |
| GET | `/assessments/{assessment_id}` | `patients:read` |
| GET | `/assessments/{assessment_id}/history` | `patients:read` |
| GET | `/patients/{patient_id}/assessments` | `patients:read` |
| POST | `/assessments/{assessment_id}/review` | `assessments:review`, `patients:read` |
| GET | `/assessments/{assessment_id}/report` | `patients:read` |
| GET | `/ai/status` | `ai:use` |
| POST | `/ai/ask` | `ai:use`, `patients:read` |
| POST | `/ai/summarize` | `ai:use`, `patients:read` |
| GET | `/ai/summaries/{summary_id}` | `ai:use`, `patients:read` |
| GET | `/ai/history` | `ai:use`, `patients:read` |
| POST | `/ai/clinical-insights` | `ai:use`, `patients:read` |
| POST | `/ai/extract` | `ai:use`, `patients:read` |
| GET | `/analytics/dashboard` | sign-in |
| GET | `/analytics/risk-distribution` | `analytics:read` |
| GET | `/analytics/risk-trend` | `analytics:read` |
| GET | `/analytics/population` | `analytics:read` |
| GET | `/analytics/model-performance` | `analytics:read` |
| GET | `/analytics/assessments.csv` | `analytics:read`, `patients:read` |
| GET | `/alerts` | `patients:read` |
| POST | `/alerts/{alert_id}/acknowledge` | `patients:read` |
| GET | `/models` | `models:read` |
| GET | `/models/{model_id}/metrics` | `models:read` |
| POST | `/models/train` | `models:train` |
| GET | `/models/jobs/latest` | `models:read` |
| POST | `/models/{model_id}/activate` | `models:train` |
| GET | `/users` | `users:manage` |
| POST | `/users` | `users:manage` |
| PATCH | `/users/{user_id}` | `users:manage` |
| GET | `/audit/filters` | `audit:read` |
| GET | `/audit` | `audit:read` |
| GET | `/system/status` | `users:manage` |
| GET | `/health/live` | nothing |
| GET | `/health/ready` | nothing |

## Roles

| Permission | admin | clinician | nurse | analyst |
|---|---|---|---|---|
| `patients:read` | yes | yes | yes |  |
| `patients:read_all` | yes |  |  |  |
| `patients:write` | yes | yes |  |  |
| `records:upload` | yes | yes | yes |  |
| `assessments:run` | yes | yes | yes |  |
| `assessments:review` | yes | yes |  |  |
| `ai:use` | yes | yes | yes |  |
| `analytics:read` | yes | yes |  | yes |
| `models:read` | yes | yes |  | yes |
| `models:train` | yes |  |  |  |
| `users:manage` | yes |  |  |  |
| `audit:read` | yes |  |  |  |
