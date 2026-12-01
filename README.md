# Global TrustNet

AI-powered financial crime detection and transaction intelligence — a working full-stack RegTech
prototype.

Global TrustNet profiles individual financial behaviour, tracks multi-hop fund flows across a
transaction network, and combines both signals into one explainable risk score. Every number on the
dashboard is computed by the models in this repository from a synthetic dataset. There is no static
mock data and no connection to real banking systems.

> **Important:** risk scores are investigation priorities, not probabilities of criminal conduct.
> The platform never blocks an account automatically; consequential action requires human review.

---

## Contents

1. [Feature overview](#feature-overview)
2. [Architecture](#architecture)
3. [Quick start](#quick-start)
4. [First account](#first-account)
5. [Configuration](#configuration)
6. [Gemini assistant setup](#gemini-assistant-setup)
7. [Machine learning methodology](#machine-learning-methodology)
8. [Graph analysis](#graph-analysis)
9. [Unified risk engine](#unified-risk-engine)
10. [Simulation engine](#simulation-engine)
11. [API reference](#api-reference)
12. [Database schema](#database-schema)
13. [Security](#security)
14. [Testing](#testing)
15. [Docker](#docker)
16. [Deploying to GitHub](#deploying-to-github)
17. [Limitations and non-goals](#limitations-and-non-goals)

---

## Feature overview

Nine screens, all wired to the live FastAPI backend:

| Screen | What it does |
| --- | --- |
| **Login** | HMAC-signed session tokens, role-based access (analyst / senior analyst / admin), environment-provisioned credentials |
| **Global overview** | Volume, accounts, open alerts, high-risk counts, risk distribution, daily activity chart, holographic globe with cross-border corridors, live detection stream over WebSocket |
| **Transaction monitoring** | Server-side filters (country, amount, date range, risk band, type, free text), pagination, CSV export, transaction dossier with model evidence and integrity hash |
| **Financial profiles** | KYC status, verified income/resources, personal baseline (mean, median/MAD, EWMA), history chart, anomaly gauge, recipient patterns, per-component scores |
| **Transaction network** | Cytoscape graph of accounts and transfers, BFS expansion, filter by period/edge risk, cycle list, degree-centrality ranking, path and temporal-sequence evidence |
| **Investigation centre** | Alert queue, component breakdown, model reasons, supporting transactions, mini network, AI summary, case notes, status workflow with RBAC |
| **AI assistant** | Grounded chat over a selected alert/account, source badge (Gemini vs local fallback), visible context, safety rules |
| **Model lab** | Real held-out metrics, confusion matrix, feature importance, calibration, dataset composition, autoencoder experiment, model registry |
| **Settings** | Editable risk weights and thresholds, simulation interval, integration/database/model status, crypto self-checks, audit log |

The backend also exposes a live simulation engine with eight scenarios (normal, high-value anomaly,
splitting, rapid movement, multi-hop, circular, cross-border, legitimate high value) that writes real
rows and pushes scored results to every connected dashboard.

---

## Architecture

```
frontend/  React 18 + TypeScript + Vite + Tailwind + Recharts + Cytoscape + Framer Motion
      │  REST /api/*  +  WebSocket /ws/dashboard
      ▼
backend/   FastAPI + Pydantic v2 + SQLAlchemy 2
      ├── api/         routers (auth, accounts, transactions, analysis, risk, graph, simulation, assistant, models, settings, ws)
      ├── services/    feature orchestration, risk scoring, synthetic generator, seed, simulation, assistant, settings
      ├── ml/          feature engineering, datasets, Isolation Forest, XGBoost, autoencoder, training pipeline
      ├── graph/       NetworkX graph, BFS/DFS, cycle detection, centrality, temporal sequences
      ├── security/    PBKDF2, HMAC tokens, RBAC, SHA-256 integrity, ECDSA + AES-GCM self-checks
      ├── models/      SQLAlchemy ORM
      └── data/        SQLite database + trained model artifacts
```

Data flow for a new transaction:

1. Row is written (simulation, manual API, or seed) with a SHA-256 integrity hash.
2. `build_features` computes 24 rolling parameters using only prior transactions.
3. Isolation Forest returns a calibrated percentile; XGBoost returns a pattern probability.
4. NetworkX evaluates cycles, fan-in/out, intermediaries, rapid forwarding and centrality.
5. The risk engine combines behaviour, graph, temporal and identity components.
6. Assessment is persisted separately from the raw transaction; an alert is created above the
   configurable threshold; connected clients receive the event.

---

## Quick start

**Requirements:** Python 3.11+ (tested on 3.13), Node.js 18+ (tested on 24), npm.

### Backend

```bash
# from the repository root
python -m venv .venv
# Windows (Git Bash)
./.venv/Scripts/python -m pip install -r backend/requirements.txt
# macOS / Linux
./.venv/bin/python -m pip install -r backend/requirements.txt

cd backend
PYTHONPATH=. ../.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8011
```

On macOS/Linux use `PYTHONPATH=. ../.venv/bin/python -m uvicorn ...`.

First boot trains the models (≈30 s), seeds ~2,800 synthetic transactions through the full pipeline
(≈10 s) and creates alerts. Later boots load cached artifacts from `backend/data/models`. Interactive
API docs: <http://127.0.0.1:8011/docs>.

> Port 8000 is used by another application on the development machine this was built on, so the
> examples use 8011. Any free port works — set `VITE_API_URL` to match.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. `frontend/.env` points at `http://127.0.0.1:8011`; change it if your
API runs elsewhere.

### Useful scripts

```bash
cd backend
PYTHONPATH=. ../.venv/Scripts/python scripts/seed.py --reset --accounts 160 --seed 42
PYTHONPATH=. ../.venv/Scripts/python scripts/train.py --force
PYTHONPATH=. ../.venv/Scripts/python scripts/smoke_test.py http://127.0.0.1:8011
PYTHONPATH=. ../.venv/Scripts/python -m pytest
```

---

## First account

There are no built-in logins. The first account is created once, on startup, while the user table is
empty, from environment variables (see `backend/.env.example`):

| Variable | Purpose |
| --- | --- |
| `BOOTSTRAP_EMAIL` | Sign-in address of the first account |
| `BOOTSTRAP_PASSWORD` | Its password; if unset, one is generated and logged once |
| `BOOTSTRAP_NAME` | Display name (default: *Platform Administrator*) |
| `BOOTSTRAP_ROLE` | `analyst`, `senior_analyst` or `admin` (default: `admin`) |

Passwords are stored as PBKDF2-HMAC-SHA256 hashes. Once any user exists the bootstrap step does
nothing, so restarts and redeploys never recreate or reset accounts. Additional accounts are created
by inserting a row with a password hash from `app.security.security.hash_password`.

### Email verification, password reset and two-factor

* New accounts start unusable: `POST /api/auth/register` creates the user and emails a 6-digit code,
  and `POST /api/auth/verify-email` must accept it before login succeeds. `POST /api/auth/resend-code`
  issues another (throttled per address and purpose).
* `POST /api/auth/forgot-password` issues a single-use reset code; `POST /api/auth/reset-password`
  sets the new password and confirms the address at the same time. Unknown addresses get the same
  response, so accounts cannot be enumerated.
* Codes are generated with `secrets`, stored only as HMAC-SHA256 hashes, expire (10 minutes by
  default), allow a bounded number of attempts and are consumed on success. Every step is audited.
* Two-factor: `POST /api/auth/mfa/setup` (password required) returns a TOTP secret and `otpauth://`
  URI for any authenticator app; `mfa/enable` confirms one code. Login then returns `mfa_required`
  with a 5-minute challenge token that only `POST /api/auth/mfa/verify` accepts — the challenge cannot
  be used as a session token, and the last accepted time step is stored so codes cannot be replayed.
  Disabling needs the password plus a current code.
* Mail is sent over an HTTPS API, never SMTP: free instances on Render and similar hosts cannot reach
  outbound SMTP ports (25, 465, 587). SMTP2GO, Mailjet, SendGrid and Brevo are all supported; set the
  credential for any one of them and it becomes the active provider. Without a provider the code is
  written to the server log so local development works. The API only returns `dev_code` when no
  provider is configured **and** `ENVIRONMENT` is not `production`.
* `ALLOW_REGISTRATION=false` closes self-service sign-up; existing accounts keep working.

---

## Configuration

Copy `.env.example` to `.env` at the repository root (or `backend/.env`). Only the backend reads
these values.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | SQLite at `backend/data/trustnet.db` | Set to `postgresql+psycopg://user:pass@host/db` for PostgreSQL |
| `GEMINI_API_KEY` | empty | Enables Gemini explanations; empty uses the local fallback |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Any Gemini model name you have access to |
| `SECRET_KEY` | dev placeholder | HMAC signing key for session tokens — change in production |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | CORS allow-list |
| `EXTRA_ORIGINS` | localhost variants | Additional CORS origins |
| `RISK_W_*` | 0.35 / 0.30 / 0.20 / 0.15 | Initial risk weights (normalised at runtime) |
| `RISK_THRESHOLD_*` | 40 / 60 / 78 | Band boundaries |
| `ALERT_THRESHOLD` | 55 | Minimum score to create an alert |
| `IF_CONTAMINATION` | 0.06 | Isolation Forest contamination |
| `XGB_THRESHOLD` | 0.5 | XGBoost decision threshold |
| `AUTOENCODER_ENABLED` | false | Runs the optional autoencoder experiment at startup |
| `SIMULATION_INTERVAL_SECONDS` | 2.5 | Default simulation tick interval |
| `EMAIL_PROVIDER` | auto | Forces `smtp2go`, `mailjet`, `sendgrid` or `brevo`; otherwise the first configured provider is used |
| `EMAIL_FROM` | empty | Verified sender address at the active provider |
| `EMAIL_FROM_NAME` | `Global TrustNet` | Display name on outgoing mail |
| `SMTP2GO_API_KEY` | empty | SMTP2GO API key |
| `MAILJET_API_KEY` / `MAILJET_API_SECRET` | empty | Mailjet API key and secret |
| `SENDGRID_API_KEY` | empty | SendGrid API key |
| `BREVO_API_KEY` | empty | Brevo API key (needs transactional sending activated by Brevo support) |
| `ALLOW_REGISTRATION` | true | Self-service sign-up |
| `REQUIRE_EMAIL_VERIFICATION` | true | Block login until the email code is accepted |
| `OTP_TTL_MINUTES` | 10 | Code lifetime |
| `OTP_MAX_ATTEMPTS` | 5 | Wrong guesses before a code is burnt |
| `OTP_RESEND_SECONDS` | 60 | Minimum gap between code requests |
| `MFA_ISSUER` | `Global TrustNet` | Label shown in authenticator apps |

PostgreSQL is supported but requires `psycopg` (included in `requirements.txt`).

---

## Gemini assistant setup

1. Create an API key in Google AI Studio for the Gemini API.
2. Add it to your untracked `.env`:
   ```
   GEMINI_API_KEY=your-key-here
   GEMINI_MODEL=gemini-2.0-flash
   ```
3. Restart the API. `GET /api/settings/system` reports `ai.configured: true`.

The assistant receives only a compact summary of synthetic alert data, is instructed never to
recalculate scores, invent evidence, imply guilt or recommend automatic blocking. When the key is
missing, quota-limited or the call fails, a deterministic local explainer built from the same alert
payload answers instead — the UI labels which source produced the text.

---

## Machine learning methodology

### Feature engineering (`backend/app/ml/features.py`)

24 parameters per outgoing transaction, computed from prior activity only:

* **Amount** — amount, prior average, prior median, MAD, standard deviation, robust z-score, classic
  z-score, EWMA, max usual amount, cumulative value.
* **Frequency** — 24 h / 7 d / 30 d counts, interval since previous transfer, dormant-account
  reactivation, activity vs historical weekly rate.
* **Recipients** — new recipients in 24 h, unique recipients, diversity ratio, new-recipient flag,
  relationship change.
* **Capacity** — verified income, income-to-transfer ratio, available funds, savings, source-of-funds
  consistency.
* **Network** — funding-account intermediaries (7 d), return-edge/shared-upstream circular proxy,
  rapid dispersal, cross-border count, inbound/outbound amount correlation, splitting indicator,
  holding time, destination-country variation.

### Model 1 — Isolation Forest

240 trees, contamination 0.06, trained on the synthetic feature matrix. The raw
`-score_samples` value is mapped to a **calibrated anomaly percentile 0–100** against the training
distribution (`100 × P_train(raw ≤ raw(x))`). This is an anomaly ranking, not a fraud probability —
stated in the API, UI and metadata.

Held-out results (independent corpus, seed 91): ROC AUC **0.938**, mean score 91.1 for suspicious vs
47.6 for normal transactions, 9.8 % of test rows flagged.

### Model 2 — XGBoost

400 trees, depth 4, learning rate 0.06, `hist`, early stopping on the validation split. Inputs are the
10 specified pattern features. Splits use `GroupShuffleSplit` by sender account, and evaluation uses
a **separately generated corpus** so no account or generated scenario instance appears in training.

Held-out results (1,957 rows, 242 suspicious):

| Metric | Value |
| --- | --- |
| Precision | 0.968 |
| Recall | 0.988 |
| F1 | 0.978 |
| False-positive rate | 0.47 % (8 / 1715 normal) |
| ROC AUC | 0.9995 |
| PR AUC | 0.9969 |
| Confusion matrix | TN 1707 · FP 8 · FN 3 · TP 239 |

**Disclosure.** Labels are scenario ground truth produced by synthetic rules. Strong separability is
expected and does **not** imply real-world fraud-detection performance. Evaluation on a differently
seeded corpus mitigates, but cannot eliminate, rule memorisation. The Model Lab displays this
limitation permanently.

### Model 3 — graph analysis

NetworkX `MultiDiGraph`; see [Graph analysis](#graph-analysis).

### Model 4 — statistical behaviour analysis

Z-score, median absolute deviation (`MAD`-based robust z-score), exponentially weighted moving
average (α = 0.25) and simple amount correlation. New accounts with no history fall back to
documented defaults (zero deviation, 720 h interval) rather than producing undefined values; extreme
values are clipped in the models and in UI presentation.

### Model 5 — optional autoencoder

A bottleneck autoencoder reconstructs the behavioural feature vector and ranks transactions by
reconstruction-error percentile. If PyTorch is installed it trains a real torch autoencoder;
otherwise a scikit-learn MLP with an equivalent 16→6→16 bottleneck is used and labelled as such.
Enable with `AUTOENCODER_ENABLED=true`. It is deliberately excluded from the primary risk score.

### Weight calibration

On the validation split the discriminative strength (univariate ROC AUC − 0.5) of each component
proxy is measured and normalised into suggested weights. The current suggestion is behaviour 0.285,
graph 0.242, temporal 0.314, identity 0.159. Operators can override weights in Settings; those edits
are normalised, audited and do not retrain the models.

---

## Graph analysis

`backend/app/graph/network.py` builds edges containing amount, timestamp, transaction id, type,
country, direction and stored risk:

* **BFS** — connected accounts with hop distances (depth-limited).
* **DFS** — multi-hop fund-flow paths, bounded to avoid combinatorial blow-up.
* **Cycle detection** — bounded depth-first cycles through an account plus a global cycle sweep.
* **Degree centrality** — ranks highly connected accounts.
* **Temporal analysis** — inbound→outbound sequences with holding time and forwarded ratio.
* **Amount correlation** — inbound vs outbound value similarity.

Graph connectivity is an **investigative estimate** of fund-flow relationships. It never proves that
the same funds physically travelled along a path, and every graph payload carries that disclaimer.

---

## Unified risk engine

```
R = w₁·B + w₂·G + w₃·T + w₄·I

B = 0.6 × Isolation Forest percentile + 0.4 × 100 × XGBoost probability
G = network risk (cycles, fan-in/out, rapid forwarding, cross-border, intermediaries, centrality)
T = robust amount deviation, frequency spike, splitting, short holding time, dormancy
I = simulated KYC state + source-of-funds consistency
```

Defaults: `w = (0.35, 0.30, 0.20, 0.15)`. Bands: low < 40, moderate 40–59.9, high 60–77.9,
critical ≥ 78; alerts are created at ≥ 55. Weights and thresholds are runtime-configurable and
persisted with an audit trail. Scores are priorities for investigation, not declarations of guilt.

---

## Simulation engine

The engine (`backend/app/services/simulation.py`) produces real transaction rows and pushes scored
results over WebSocket. Scenario packs: `mixed`, `normal`, `suspicious`, `cross_border`.

| Code | Scenario | Expected signal |
| --- | --- | --- |
| A | Normal activity | Stable baseline, low risk |
| B | Unusual high-value transfer | Amount deviation |
| C | Transaction splitting | Similar-value transfers in a short window |
| D | Rapid fund movement | Short holding time, rapid dispersal |
| E | Multi-hop transfers | Intermediary chain |
| F | Circular transactions | Cycle detection |
| G | Cross-border activity | Geographic variation (often legitimate) |
| H | Legitimate high-value activity | Resources justify the amount (false-positive control) |

Control it from the Overview page or via `POST /api/simulation/{start,stop,pause,resume,reset,scenario}`.

---

## API reference

All endpoints require `Authorization: Bearer <token>` except `/api/health` and `/api/auth/login`.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | DB, model and AI status |
| POST | `/api/auth/login` | Returns signed token |
| GET | `/api/auth/me` | Current user |
| GET | `/api/dashboard/summary` | Aggregates, routes, activity, recent alerts |
| GET | `/api/accounts` | Search, country, KYC, risk, pagination |
| GET | `/api/accounts/{id}` | Profile, stats, fresh risk assessment |
| GET | `/api/accounts/{id}/profile` | Baseline, recipients, history |
| GET | `/api/accounts/{id}/transactions` | Account ledger |
| GET | `/api/transactions` | Filters: q, country, amount, dates, risk, type, scenario, sort |
| POST | `/api/transactions` | Writes a transaction and scores it immediately |
| GET | `/api/transactions/{id}` | Transaction + stored assessment |
| POST | `/api/analyze/transaction` | Existing id or what-if (`sender_id`, `receiver_id`, `amount`) |
| POST | `/api/analyze/account/{id}` | Recompute and persist account assessment |
| POST | `/api/analyze/network?refresh=` | Graph analysis + optional corpus rescoring |
| GET | `/api/risk/alerts` | Filter by status/category/account |
| GET | `/api/risk/alerts/{id}` | Evidence bundle, network, case log |
| PATCH | `/api/risk/alerts/{id}` | Status change (senior analyst+) |
| POST | `/api/risk/alerts/{id}/investigations` | Open case record |
| GET | `/api/risk/score/{account_id}` | Current account risk |
| GET | `/api/risk/stats` | Alert counts by band/status |
| GET | `/api/graph/network` | Global graph with cycles and centrality |
| GET | `/api/graph/account/{id}?depth=` | BFS subgraph, paths, sequences |
| POST | `/api/simulation/start\|stop\|pause\|resume\|reset\|scenario` | Simulation control |
| GET | `/api/simulation/status` | Engine state |
| POST | `/api/assistant/explain` | Alert/account/transaction explanation |
| POST | `/api/assistant/investigate` | Investigation summary |
| GET | `/api/models/performance` | Metadata and registry |
| GET | `/api/models/status` | Registry state |
| POST | `/api/models/train` | Retrain (admin) |
| GET/PUT | `/api/settings` | Read / update weights, thresholds (admin) |
| GET | `/api/settings/audit-logs` | Audit trail (senior analyst+) |
| GET | `/api/settings/system` | Integration and security status |
| POST | `/api/settings/security/demo` | SHA-256 / ECDSA / AES-GCM demonstration |
| POST | `/api/auth/register` | Self-service sign-up, sends verification code |
| POST | `/api/auth/verify-email` | Confirm code, returns a session |
| POST | `/api/auth/resend-code` | New verification or reset code (throttled) |
| POST | `/api/auth/forgot-password` | Issue a reset code |
| POST | `/api/auth/reset-password` | Reset the password with a code |
| POST | `/api/auth/mfa/setup\|enable\|disable` | TOTP enrolment and teardown |
| POST | `/api/auth/mfa/verify` | Complete a login challenge |
| WS | `/ws/dashboard` | Simulation and dataset events |

---

## Database schema

`users`, `one_time_codes`, `accounts`, `financial_profiles`, `transactions`, `recipients`,
`risk_alerts`, `risk_assessments`, `investigations`, `model_versions`, `audit_logs`,
`system_settings`.

Primary and foreign keys, indexes on sender/receiver/time, alert creation time and assessment
account/time. Model outputs live in `risk_assessments` and `risk_alerts`, never overwriting raw
transaction fields except the derived `risk_score` / `risk_category` columns.

Seeded deterministically with `scripts/seed.py` (same seed → same dataset).

---

## Security

* PBKDF2-HMAC-SHA256 password hashing with per-user salt and 210k iterations.
* HMAC-SHA256 signed session tokens with 12-hour expiry (JWT-like, no external dependency).
* Role-based access control enforced through FastAPI dependencies: analyst, senior analyst, admin.
* Pydantic request validation, bounded query parameters and consistent HTTP status codes.
* CORS restricted to configured frontend origins.
* SHA-256 canonical transaction integrity hashes stored with each transaction.
* ECDSA P-256 signing and AES-256-GCM at-rest encryption demonstrations (clearly labelled demos, not
  a KYC provider or HSM).
* Audit logging for logins, analysis runs, alert changes, simulations, settings and investigations.
* Secrets are read only by the backend from environment variables; the frontend receives status flags
  only. `.env` and model binaries are git-ignored.

For production: terminate TLS, rotate `SECRET_KEY`, set a strong `BOOTSTRAP_PASSWORD` before the
first boot, move to PostgreSQL with least-privilege credentials, and place the API behind a gateway.

---

## Testing

```bash
cd backend
PYTHONPATH=. ../.venv/Scripts/python -m pytest
```

11 integration tests cover health, auth/RBAC, dashboard, accounts, transaction filters, analysis
(including what-if), alerts and evidence, graph integrity, simulation generation, assistant fallback,
model metrics consistency and the WebSocket handshake. All pass.

With the API running:

```bash
PYTHONPATH=. ../.venv/Scripts/python scripts/smoke_test.py http://127.0.0.1:8011
```

The smoke script performs 40 checks across every endpoint, RBAC edge cases and a live simulation
tick.

Frontend checks: `npm run build` (TypeScript + Vite production build). The UI was exercised in a
browser for login, overview, transactions, account profile, network, investigation centre, assistant,
model lab and settings.

---

## Docker

```bash
docker compose up --build
```

Runs PostgreSQL 16, the FastAPI service (port 8011) and an nginx-served frontend (port 8080) that
proxies `/api` and `/ws` to the API. Environment values can be overridden with a root `.env`.

---

## Deploying to GitHub

The repository is initialised locally with a clean commit. To publish it:

```bash
# create an empty repository in your GitHub account, then:
git remote add origin https://github.com/<your-account>/global-trustnet.git
git branch -M main
git push -u origin main
```

No remote is configured and no credentials are stored in this workspace, so pushing must be done by
the account owner. Before publishing, confirm `.env` is untracked, `SECRET_KEY` is not a real secret,
and `backend/data/*.db` / trained artifacts remain ignored.

GitHub hosts the source, not the running app: GitHub Pages serves static files only, so it cannot run
the FastAPI service, the models or the WebSocket feed. A public deployment needs a Python host plus
PostgreSQL; the frontend is a static Vite build and can sit on the same host or any static host.

### Deploying with Render

The repository includes `render.yaml`, a Render Blueprint that provisions the API, the static site and
an optional PostgreSQL database in one step:

1. Push the repository to GitHub (steps above).
2. In Render: **New → Blueprint**, pick the repository. Render reads `render.yaml`.
3. Fill the values it prompts for (`sync: false`):
   - `GEMINI_API_KEY` — optional, see below. Leave blank to keep the local explainer.
   - `FRONTEND_ORIGIN` — the static site URL once it exists, e.g. `https://trustnet-web.onrender.com`.
   - `VITE_API_URL` — the API URL, e.g. `https://trustnet-api.onrender.com`, then trigger a redeploy of
     `trustnet-web` so the build picks it up.
   - `EMAIL_FROM` and one provider credential (`SMTP2GO_API_KEY`, or `MAILJET_API_KEY` +
     `MAILJET_API_SECRET`, or `SENDGRID_API_KEY`) so verification codes can be delivered. Leave them
     empty and codes only reach the server log.
4. Open the API's `/api/health`; the first boot seeds synthetic data and trains the models, so expect
   a slow start. `SECRET_KEY` is generated automatically and never committed.

`DATABASE_URL` is injected from the managed database; `postgresql://` URLs are rewritten to the
`psycopg` 3 driver at startup. On free tiers the service sleeps when idle and the filesystem is
ephemeral, so PostgreSQL (not SQLite) is required for data to survive a restart.

### Where the Gemini key goes

Get a key from Google AI Studio (https://aistudio.google.com/apikey → *Create API key*), then:

- **Locally:** `GEMINI_API_KEY=...` in `backend/.env` (gitignored), restart uvicorn.
- **Hosted:** the `GEMINI_API_KEY` environment variable in the Render service settings.

It is read only by the backend (`app/config.py`) and sent only to Google. Never place it in
`frontend/`, `VITE_*` variables, or any committed file: Vite inlines those into the browser bundle.
Confirm it took effect with `GET /api/settings` (`ai_configured: true`) or the Settings page.

---

## Limitations and non-goals

* All accounts, transactions, KYC and resources are synthetic. No real bank or customer data.
* The models are real, but the labels are rule-derived; the metrics are not production claims.
* Graph paths estimate fund-flow relationships, not proven physical money movement.
* Isolation Forest gives anomaly rankings, not probabilities of fraud.
* The AI assistant explains stored evidence; it cannot recalculate scores and may fall back to
  deterministic templates.
* No automated account blocking, reporting or enforcement is implemented by design.
* Authentication is a single provisioned account without self-service reset; rate limiting is
  in-memory and storage is local to the instance.
