# Architecture

```
Browser ── nginx ── FastAPI ──┬── PostgreSQL   records, embeddings, assessments, audit
          (static   (API)     ├── Redis        rate limits, job queue
           files)             └── Celery       document text, written answers, training
                                    └── language model (optional)
```

## Backend (`backend/app`)

| Folder | Contents |
|---|---|
| `api` | Routes: input checks and permissions only |
| `services` | Work that spans several records: assessments, documents, reports, sign-in, audit |
| `repositories` | Patient queries. Every one is limited to what the signed-in user may see |
| `ml` | Simulator, features, training, evaluation, model registry, inference, NEWS2 |
| `rag` | Text extraction, embeddings, retrieval, instruction filtering |
| `ai` | Term extraction, prompts, providers, citation checks |
| `security` | Passwords, tokens, permissions, rate limits, upload checks |

## An assessment

1. `build_features()` reads the record up to a point in time. Training uses the same function, so the two cannot drift.
2. The active model file is checked against its stored SHA-256, then gives a calibrated probability.
3. Twenty models refitted on resampled data give the range; SHAP gives each factor's contribution.
4. Fixed rules combine the category, NEWS2 and missing data into a review priority. No second probability is made.
5. The inputs, model version and result are stored and never edited. A review is added beside them.

The screen keeps five ideas apart: probability, category, model range, data completeness and uncertainty. The range shows
how far the estimate moves when the model is refitted. It is not the chance that the estimate is right.

## A question

1. The user's access to the patient is checked. Anyone else's patient looks as if it does not exist.
2. Passages come from structured facts and document chunks of that patient only. The FAISS index is built per request from
   that patient's rows, and combined with keyword (BM25) ranking.
3. Text that looks like instructions to an AI is removed from passages.
4. Excerpts are returned at once. If a language model is available, a worker writes an answer meanwhile.
5. Statements are dropped if they lack a valid citation, contain a number absent from the cited source, claim a risk level,
   give a treatment instruction or claim a cause. The number dropped is stored.
6. If nothing supports an answer, the page says so and lists the closest records.

These checks catch invented numbers and citations. They cannot prove that wording is a fair reading of its source, so the
source is always shown next to it.

## Documents

An upload is checked by content, size and type, stored under a random name, and read by a worker. Extracted terms keep
their exact position in the text, and whether they were negated, uncertain or about a relative. Nothing enters the
structured record until a clinician confirms it.

## Frontend (`frontend/src`)

React and TypeScript with TanStack Query for server data, React Hook Form and Zod for forms, Radix primitives for dialogs,
menus and tabs, and Recharts. `pages` are loaded on demand; `features` holds the clinical parts; `components` the shared
ones. Colour never carries meaning alone: each risk category has a word and an icon.

Every colour, text size, control height, radius and shadow is defined once, in `index.css`; pages and charts use those names
and no values of their own. `components/ui` holds the building blocks (panel, table, form, dialog, tabs, page header,
loading, empty and error states), `layouts` the sidebar, top bar and search. Tables turn into stacked rows by the width of
their own container, not of the window.
