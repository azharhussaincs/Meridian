# Meridian Clinical Risk

A decision-support platform that estimates the chance of an **unplanned ICU transfer within 48 hours** from electronic
medical records, shows what influenced the estimate, and lets a clinician question the record and sign off the result.

> **Research prototype.** All patients are synthetic. The model learned from simulated data, is not clinically validated,
> and must not be used for care. It is not a medical device, and no HIPAA or other regulatory compliance is claimed.
> A qualified clinician must review every output.

## Start and stop

**1. Set up once.** Needs Docker with Compose. Local mode also needs Node.js 22 or newer (tested with 24),
and either [uv](https://docs.astral.sh/uv/) or Python 3.12.

```bash
cp .env.example .env
```

In `.env`, set `JWT_SECRET` (the file shows how to generate one), `POSTGRES_PASSWORD` (also inside `DATABASE_URL`) and
`DEMO_USER_PASSWORD`.

The scripts install the Python packages for you. To install them yourself from
[`requirements.txt`](requirements.txt), with Python 3.12:

```bash
python3.12 -m venv backend/.venv && backend/.venv/bin/pip install -r requirements.txt
```

**2. Start.**

```bash
./start.sh
```

This checks your computer, starts everything, waits until it works and prints the addresses. The first start also installs
packages, trains a model if there is none, and creates 140 synthetic patients, so it takes several minutes. To run everything
in Docker instead:

```bash
./start.sh --docker
```

**3. Stop.** This stops everything in this project, in either mode, and keeps your data. To switch modes, stop first.

```bash
./stop.sh
```

| | Local mode | Docker mode |
|---|---|---|
| Web app | <http://localhost:5180> | <http://localhost:5180> |
| API | <http://127.0.0.1:8010> ([documentation](http://127.0.0.1:8010/docs)) | Through the web app only, at `http://localhost:5180/api/v1` |
| Logs | `tail -f logs/backend.log logs/worker.log logs/frontend.log` | `docker compose --profile app logs -f` |

Only one mode can run at a time, because they share one database and one web address. Other options:

| Command | Does |
|---|---|
| `./start.sh --retrain` | Trains a new model and puts it into use, then starts |
| `./start.sh --help`, `./stop.sh --help` | Lists the options |

**Sign in as administrator:**

| Username | Password |
|---|---|
| `admin` | `admin` |

> **Change `admin` / `admin` before this system is used anywhere outside the isolated class demonstration.** It is a published
> password on an account that can read every record and manage every user. Change it from the account menu, at the top right.
> To never have this sign-in, leave `DEMO_ADMIN_PASSWORD` empty in `.env` before the first start.
> The API refuses to start in production while `DEMO_ADMIN_PASSWORD` is set.

The account is created once and stored with an Argon2 password hash. Restarts do not duplicate it or reset a password you changed.
It has the email address `admin@demo.example.com`, which works in place of the username.

**Other accounts** sign in with their email address and `DEMO_USER_PASSWORD`:

| Account | Sees |
|---|---|
| `clinician@demo.example.com` (also `clinician2@`, `clinician3@`) | Own patients; assesses and signs off |
| `nurse@demo.example.com` | Care-team patients; records vital signs, uploads and assesses, cannot sign off |
| `analyst@demo.example.com` | Totals and model performance, no patient records |

### If something goes wrong

| Problem | What to do |
|---|---|
| Port already in use | The message names the program. Stop it, or change `FRONTEND_PORT`, `BACKEND_PORT`, `POSTGRES_PORT` or `REDIS_PORT` in `.env`. A new web port must also be in `CORS_ORIGINS`; a new database or Redis port must also be in `DATABASE_URL` or `REDIS_URL` |
| Database error | `docker compose logs postgres`, then `logs/setup.log`. If you changed `POSTGRES_PASSWORD` after the first start, set the old one again: the database keeps it |
| Redis error | `docker compose logs redis` |
| Model missing | Run `./start.sh` again. It trains a model when none is usable |
| Written explanations unavailable | Risk scores still work and answers show excerpts from the record. Start Ollama, or see [language model setup](docs/DEPLOYMENT.md#language-model) |
| Docker error | Check that Docker is running with `docker info`, then read `logs/docker.log` |
| Web app does not start | Read `logs/frontend.log`. To reinstall its packages: `npm --prefix frontend ci` |

More: [Troubleshooting](docs/TROUBLESHOOTING.md) and [Deployment](docs/DEPLOYMENT.md).

## What it does

| Page | Purpose |
|---|---|
| Clinical Dashboard | Key figures, priority review queue, risk distribution and trend, open alerts, recent assessments |
| Patient Registry | Search, filter and sort patients; add one; open their record, latest assessment or the copilot |
| Patient workspace | One patient's overview, vital signs, laboratory results, history, medications, allergies, notes, documents and assessments |
| Risk Assessment | Two stages: choose the patient and check the data, then read the estimate, its explanation, evidence and limits, and record a review. PDF report |
| Clinical AI Copilot | Questions about one patient's record. AI text and record evidence are kept apart, and each source opens where it came from |
| Clinical Analytics | Population, risk by diagnosis and age, activity over time and clinician review, with CSV export |
| Model Intelligence | How the model was built, its measured results, comparisons, main drivers, patient groups, training data and retraining |
| User Management | Add people, change roles, block access (administrators) |
| Audit Logs | Who did what, filtered by person, action, outcome and period (administrators) |
| System Settings | Live state of every service and the configuration in use, read-only (administrators) |

Pictures of every page: [Screenshots](docs/SCREENSHOTS.md).

## Data: what it is and where it comes from

**No outside dataset was used, so there is no dataset download link.** This project makes its own data. The source is a
program in this repository, [`backend/app/ml/synthetic.py`](backend/app/ml/synthetic.py), which invents patients. No record
belongs to a real person, and the values were not copied from or fitted to a real hospital's data.

Real intensive-care datasets exist, but they need an approved application and training in handling patient data, and their
records must not be shared. They were **not used here**. To repeat this work on real data, start with:

- [MIMIC-IV](https://physionet.org/content/mimiciv/), one hospital in Boston
- [eICU Collaborative Research Database](https://physionet.org/content/eicu-crd/), many hospitals in the United States

### Size

| | Training data | Demonstration data |
|---|---|---|
| Purpose | Train and test the model | What you see in the app |
| Patients | 6,000 | 140 |
| Hospital stays | 9,459 | 220 |
| Stays that ended in an ICU transfer | 816 (8.6%) | |
| Columns | 30 inputs and 1 answer (transfer or not), plus patient number and condition for checking | Full records |
| Also contains | | 562 documents, more than 500 assessments |
| Size on disk | 1.5 MB in three CSV files | In PostgreSQL |
| Where | `data/processed/train.csv`, `validation.csv`, `test.csv` (created by training) | PostgreSQL |
| Random seed | 20260101 | 424242 |

The same seed gives the same patients again. The demonstration patients were never used for training.

### How the training data is divided

| Part | Used for | Patients | Stays | Transfers |
|---|---|---|---|---|
| Training, 60% | Learning, and choosing the algorithm | 3,600 | 5,660 | 483 |
| Validation, 20% | Adjusting probabilities and setting the risk thresholds | 1,200 | 1,901 | 173 |
| Test, 20% | One final measurement | 1,200 | 1,898 | 160 |

The split is by patient. Nobody appears in two parts, so the model cannot score well by recognising a patient.

### How a patient is made

- **Conditions:** pneumonia, sepsis, heart failure, COPD flare-up, acute kidney injury, gastrointestinal bleeding, cellulitis
  and planned knee replacement.
- **Measurements:** each stay gets a hidden severity that rises or falls. Vital signs every 6 hours and blood tests every
  24 hours are noisy signs of it. Some are left out on purpose: 12% of stays have no lactate result, for example.
- **Answer to predict:** severity, its direction, age and long-term illness set the chance of ICU transfer, plus a random part
  that nobody measured. The model never sees the hidden severity.
- **Deliberate test cases in the demonstration data:** an allergy that conflicts with a document, missing blood results, and
  a document that tries to give the AI instructions.

The simulator was adjusted once during development because the first version produced hardly any very ill patients. That
affects the results below.

## Models: which, and why

| Job | What is used | Type | Trained here? |
|---|---|---|---|
| **Risk percentage** | [Logistic regression](https://scikit-learn.org/stable/modules/linear_model.html#logistic-regression) (scikit-learn), version `v20261231-044527` | Machine learning | **Yes** |
| Bedside score for comparison | [NEWS2](https://www.rcp.ac.uk/improving-care/resources/national-early-warning-score-news-2/) | Published rules | No |
| Searching the record | [`all-MiniLM-L6-v2`](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) with FAISS, combined with BM25 keyword ranking | Deep learning | No, ready-made |
| Written explanations | [`qwen2.5:7b`](https://ollama.com/library/qwen2.5:7b) through Ollama by default; Claude, OpenAI or a Hugging Face model can be set up instead | Deep learning | No, ready-made |

The only model trained in this project is a **machine learning** model. The two deep learning models only find and explain
text. They cannot change the risk percentage.

Docker trains its own copy on first start, so its version name differs. With the same data, settings and seed, the copy
trained on 31 December 2026 gave identical results.

### Which models were tried

Four machine learning algorithms were trained on the same 5,660 stays. Each was tuned with 4-fold cross-validation, keeping
each patient's records together. PR AUC measures how well a model finds rare events; higher is better.

| Algorithm | Cross-validated PR AUC | Standard error | Best settings found |
|---|---|---|---|
| **Logistic regression (chosen)** | 0.400 | 0.015 | `C=0.01` |
| Random forest | 0.402 | 0.008 | 250 trees, depth 6 |
| Gradient boosting | 0.392 | 0.013 | 80 rounds, 9 leaves |
| [XGBoost](https://xgboost.readthedocs.io/) | 0.399 | 0.019 | 200 trees, depth 4 |

### Why logistic regression

- **It was as good as the others.** All four are level within the margin of error. The rule, fixed in the code, is to keep the
  simplest algorithm within one standard error of the best.
- **It is easier to explain.** Each input adds to or takes from the score, so a clinician can see why a number is high.
- **It is small and fast.** Training all four and testing the winner took 42 seconds on a laptop, with no graphics card.

The simulator adds up its risk factors in much the same way as logistic regression does, which favours it. On real data
another algorithm might win.

### Why not deep learning for the risk percentage

The data is a small table: 5,660 rows for training and 30 columns. Neural networks usually help most with images, long text or
very large datasets, and they are harder to explain. No neural network was trained for this task, so this project cannot say
how one would have scored.

### How the risk model works

1. It reads **30 inputs** from the record:
   - age, sex and admissions in the past 12 months
   - heart rate, breathing rate, systolic blood pressure, oxygen saturation, temperature, supplemental oxygen, altered
     consciousness
   - 24-hour change in heart rate, breathing rate, systolic blood pressure and oxygen saturation
   - lactate, creatinine, urea, white cells, CRP, sodium, potassium, haemoglobin, platelets, glucose, albumin
   - chronic kidney disease, COPD, heart failure, diabetes, active cancer
2. Missing values are replaced by the training median, and the page tells the user what was missing. All inputs are then put on
   the same scale.
3. The model gives a probability, adjusted ([Platt calibration](https://scikit-learn.org/stable/modules/calibration.html)) to
   match how often transfers happened in validation data.
4. The category follows: **low** below 5.6%, **moderate** from 5.6%, **high** from 14.6%. The moderate limit was set to find at
   least 80% of transfers in validation data. The high limit was set so that at least 35% of flagged patients were transferred
   there.
5. Twenty refitted copies show how far the estimate moves. [SHAP](https://shap.readthedocs.io/) shows what raised or lowered it.

Medical terms are found in documents by rules and word lists. The language model can suggest more, and a clinician must
confirm each one before it enters the record.

### Results on patients it had never seen

| Measure | Risk model | NEWS2 |
|---|---|---|
| ROC AUC (0.5 is chance, 1 is perfect) | 0.842 (95% interval 0.807 to 0.873) | 0.806 |
| PR AUC (0.084 is chance here) | 0.430 (95% interval 0.349 to 0.507) | 0.356 |

| Threshold | Transfers found | Flagged patients who were transferred | Stays flagged |
|---|---|---|---|
| Moderate or high | 90% | 16% | 48% |
| High only | 63% | 34% | 16% |

At the high threshold, 37% of transfers were missed. These figures describe simulated patients only. The
[model card](docs/MODEL_CARD.md) has the full results and limits.

## How it works

```
Browser -> nginx -> FastAPI -> PostgreSQL   records, embeddings, results, audit
                            -> Redis        rate limits and job queue
                            -> Celery       documents, written answers, training
                                 -> language model (optional)
```

**An assessment:** read the record, calculate the probability and NEWS2, explain the influences, set a review priority by
fixed rules, store everything, then wait for a clinician to agree, disagree or ask for more information.

**A question:** check access, search only that patient's record, remove text that looks like instructions to an AI, and show
excerpts at once. If a language model is available it then writes an answer. Statements are removed if they have no valid
source, contain a number that is not in the source, or give a risk level or treatment instruction. The page says so when
the record does not hold the answer.

Without a language model everything still works, with excerpts instead of written answers.

## Technology

| Part | Tools |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, Radix (shadcn/ui style), TanStack Query, React Router, React Hook Form, Zod, Recharts |
| Backend | Python 3.12, FastAPI, Pydantic, SQLAlchemy, Alembic, Celery |
| Storage | PostgreSQL 16, Redis 7 |
| Machine learning | scikit-learn, XGBoost, SHAP, pandas, NumPy, MLflow |
| Language and search | PyTorch, Transformers, Sentence Transformers, FAISS |
| Security | JWT access tokens, Argon2id passwords, role permissions, rate limits, audit log |
| Delivery | Docker Compose, nginx |

## Folders

| Folder | Contents |
|---|---|
| `backend/app/ml` | Data simulator, inputs, training, evaluation, prediction, NEWS2 |
| `backend/app/rag` | Document text, embeddings and search |
| `backend/app/ai` | Language models, prompts, source checks, term extraction |
| `backend/app/api`, `services`, `repositories` | Routes, business rules, database queries |
| `backend/app/security` | Sign-in tokens, permissions, rate limits, upload checks |
| `backend/migrations`, `backend/tests` | Database changes and tests |
| `frontend/src` | Pages, features and shared components |
| `frontend/e2e` | Browser tests |
| `models` | Trained models, evaluation results and MLflow runs (created by training) |
| `data` | Generated datasets (created by training and seeding) |
| `logs` | Output of the services in local mode (created by `start.sh`) |
| `docker`, `scripts`, `docs` | Container files, helper scripts, documentation |

## Train the model again

```bash
./start.sh --retrain
```

This makes new data, compares the four algorithms, tests the winner and starts using it. To train without
using the result, see [Deployment](docs/DEPLOYMENT.md#commands). The recorded run took 42 seconds on a laptop.

## Known limits

- The results say nothing about real patients. There has been no clinical or outside validation.
- `qwen2.5:7b` took 4 to 12 minutes per written answer in timed runs on a laptop without a graphics card.
- `qwen2.5:7b` can say that the record holds no answer when a listed source does. The sources are always shown, so check them.
  For lists, abnormal results, history and the current risk, the matching entries are then quoted instead.
- Claude and OpenAI were tested only with simulated responses, because no keys were available.
- Source checks catch invented numbers, but cannot prove that a statement is a complete or fair reading of its source.
- There is no HTTPS, multi-factor sign-in, encryption at rest or independent security review. See
  [Security](docs/SECURITY.md).

## Checks

```bash
scripts/check.sh
```

```bash
npm --prefix frontend run test:e2e
```

Tests build their own temporary databases; demo data is not touched. The second command drives the built app in Chrome.
There are 122 backend tests, 34 frontend tests and 10 browser tests. The first command needs PostgreSQL and Redis running.

## Documentation

| | |
|---|---|
| [Screenshots](docs/SCREENSHOTS.md) | Every page, on a desktop, tablet and phone |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, design decisions |
| [API](docs/API.md) | Endpoints, permissions, errors |
| [Deployment](docs/DEPLOYMENT.md) | Development, containers, production, every command |
| [Model card](docs/MODEL_CARD.md) | Data, measured performance, limits |
| [Security](docs/SECURITY.md) | Controls in place, and what is missing |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Common problems |
| [Implementation plan](docs/IMPLEMENTATION_PLAN.md) | Original plan |
# Meridian
