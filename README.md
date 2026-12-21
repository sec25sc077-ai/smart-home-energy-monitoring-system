# WattWise — Smart Home Energy Monitoring & Intelligent Wastage Detection System

A full-stack IoT prototype that monitors household electricity, tracks room-wise
consumption, identifies residents through wearable BLE bands, detects room
occupancy with PIR sensors, finds wasted electricity with rule logic + Isolation
Forest, forecasts consumption with XGBoost, and gives residents personalised
energy-saving recommendations.

- **Resident Portal** — overview, smart home map, personal energy attribution, room cards, household balance, analytics, wastage insights, recommendations, notifications, settings.
- **Host Console (owner only)** — overview, registered households, residents & accounts, energy monitoring, rooms & sensors, IoT devices, ML analytics, wastage records, alerts, reports, Simulation Mode, system settings, security & audit log.
- **Simulation Mode** — a clearly labelled **DEMO DATA** generator so the whole system can be demonstrated without hardware. Real ESP32/PZEM/PIR/BLE devices can replace it without frontend changes.

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide icons |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, REST + WebSocket + MQTT, Uvicorn |
| Database | PostgreSQL in production, SQLite fallback for local development |
| Machine learning | scikit-learn Isolation Forest, XGBoost regression, rule engine, historical baselines |
| Hardware | ESP32, PZEM-004T v3, HC-SR501 PIR, BLE wearable bands/tags, edge gateway with offline buffer |
| Deployment | Vercel (frontend), Render (backend + managed PostgreSQL) |

### Live deployment

| Item | URL |
|---|---|
| Frontend (Vercel) | https://smart-home-energy-monitoring-system.vercel.app |
| Backend API (Render) | https://smart-home-energy-api-lt61.onrender.com (health: `/health`, docs: `/docs`) |
| Source code (GitHub) | https://github.com/sec25sc077-ai/smart-home-energy-monitoring-system |

Status checked on 2026-12-21: `/health` reports `environment: production`,
database `postgresql` connected, and `email.configured: false`. The frontend
loads and nested routes return the app on refresh. **Email OTP is not yet
active in production** — no email provider key is configured, so the app fails
closed (no codes are shown and register/login cannot complete). Add
`RESEND_API_KEY` and `EMAIL_FROM` on Render to turn real OTP on. The Render free
web service sleeps when idle, so the first request can take about 50 seconds.

## Repository structure

```
smart-home-energy-monitoring-system/
├── frontend/                 React + TypeScript + Tailwind app (Vercel)
│   ├── src/
│   │   ├── components/       UI kit, charts, OTP input, smart home map, modal, layout
│   │   ├── context/          Auth context (in-memory access token, refresh)
│   │   ├── hooks/            useFetch, useMutation, useLiveUpdates, useCountUp
│   │   ├── lib/              API client, types, formatters
│   │   └── pages/            landing, auth, resident/, host/
│   ├── vercel.json           SPA rewrites + build settings
│   ├── .env.example
│   └── package.json
├── backend/                  FastAPI application (Render / Docker)
│   ├── app/
│   │   ├── api/              auth, resident, household, rooms, iot, analytics, host, simulation_api, ws, public
│   │   ├── core/             security, OTP, rate limiting
│   │   ├── models/           SQLAlchemy models (24 tables)
│   │   ├── schemas/          Pydantic request/response validation
│   │   ├── services/         analytics, wastage, occupancy, ingest, simulation, mqtt_bridge, emailer, reporting, recommendations, provisioning, seed, system_settings, realtime, profiles
│   │   ├── ml/               features, Isolation Forest anomaly, XGBoost forecast
│   │   ├── database/         engine/session setup
│   │   └── main.py
│   ├── scripts/              generate_schema_sql.py
│   ├── tests/                pytest suite (auth, authorisation, IoT, dashboards)
│   ├── requirements.txt
│   └── Dockerfile
├── iot/
│   ├── esp32/                main_meter_node, room_node, ble_band sketches
│   ├── mqtt/                 topic + payload reference
│   ├── gateway/              gateway.py (MQTT → SQLite outbox → REST) + requirements
│   └── simulation/           simulate_mqtt.py (hardware-format MQTT publisher)
├── database/
│   ├── schema.sql            full PostgreSQL DDL (generated from models)
│   ├── migrations/001_init.sql
│   ├── timeseries_notes.sql  optional BRIN / TimescaleDB tuning
│   └── README.md
├── docs/
│   ├── DEPLOYMENT.md         Vercel + Render + PostgreSQL, verification, troubleshooting
│   ├── EMAIL_OTP.md          providers, reliability rules, testing, troubleshooting
│   └── HARDWARE.md           wiring, firmware, device registration, gateway, verification
├── docker-compose.yml        local PostgreSQL + backend + frontend
├── render.yaml               Render Blueprint (database + backend)
├── .env.example              all backend environment variables
└── README.md
```

## Features

**Energy monitoring**
- Main EB meter readings (voltage, current, power, kWh, frequency, power factor) and room-level PZEM readings.
- Room cards with live power, today/month kWh, occupancy, identified residents, sensors, device status and a status colour: green normal, orange unusual, red potential wastage, grey offline/no data.
- Interactive smart home visualisation (Desktop and mobile) with clickable rooms.
- Household view comparing the main meter with the sum of room monitors; the difference is displayed, not hidden.
- Date filters: Today, Last 7 days, Last 30 days, This month, Custom range.
- CSV and PDF reports (resident own household, host single or all households).

**Resident identification & occupancy**
- BLE bands identified per room. RSSI is used only as an approximate room indicator.
- PIR motion + BLE sightings feed an occupancy state machine: occupied → uncertain → unoccupied using a configurable timeout (default 180 s). Brief absence of motion is not treated as an empty room.
- No BLE signal → resident stays unidentified; residents are never invented.

**Attribution (individual energy monitoring)**
- 1 identified resident in a room → `individual` attribution.
- 2+ identified residents → `shared` attribution split equally.
- 0 identified residents → `unassigned` (not attributed to anyone).
- Each resident's page shows individual use, shared share, total, cost, trends, per-room breakdown, comparison with the previous period and the household context (attributed vs unassigned).

**Wastage detection**
- Rule: room unoccupied + power above `wastage_power_threshold_w + room-type allowance` sustained for `wastage_duration_seconds` → open wastage event with reason, severity, estimated wasted kWh/cost and recommended action.
- ML: Isolation Forest (contamination 0.05) flags unusual consumption as an `ml` anomaly; combined rule + ML readings produce `combined` events. Cooldowns (10 min rule, 30 min ML) prevent spam.
- Room-type allowances (e.g. kitchen fridge, bedroom standby) avoid classifying legitimate always-on loads as waste. `baseline_exempt_w` is also excluded from threshold comparisons.
- Wastage events are never auto-resolved by a new reading; host or state transitions handle status (open / acknowledged / resolved / dismissed).

**Prediction**
- XGBoost regression on daily kWh with time-ordered holdout metrics (MAE, RMSE, MAPE) and a ±20% prediction band.
- Stores next-day, next-30-day and next-7-day forecasts plus estimated cost.
- Fewer than 21 days of history → `mean_baseline` with no XGBoost accuracy claimed. The method is always shown.

**Alerts & recommendations**
- Alerts: unoccupied-room wastage, unusual consumption (ML), high live load, over-threshold projected bill, sensor offline/error, device offline, missing readings, abnormal patterns.
- Notification centre: read/unread, mark all read, clear read/all, history, per-alert email delivery status.
- Email notifications use the same provider configuration as OTP; a failed or unconfigured send is reported honestly as `failed` / `not_configured` / `skipped`.
- Recommendations generated from actual data: title, description, reason, room, estimated kWh/cost saving per month, priority; can be marked done, dismissed or reopened; refreshed on demand. Savings are always labelled estimates.

**Simulation Mode (host only)**
- Per-household start / pause / reset.
- Change room occupancy, move a resident into/out of a room, inject a power spike, disconnect/reconnect a device, trigger a sample wastage event.
- Realistic 24-hour load profiles per room type, weekend variation, occupancy-driven loads, main-meter readings that include unmonitored baseline, BLE sightings, PIR motion, device heartbeats.
- Every simulated row is stored with `is_demo=true`, `source="simulation"`; the UI shows a **DEMO DATA** badge wherever such data appears.

**Security**
- Argon2id password hashing.
- Email OTP: cryptographically secure 6-digit codes, HMAC-SHA256 hashed at rest, 5-minute expiry, 5 attempts, 60-second resend cooldown, previous code invalidated, rate limits on every auth action, clear failure handling (account stays unverified).
- Short-lived HMAC access tokens (30 min, memory only), rotating opaque refresh tokens (30 days, hashed in `user_sessions`, HttpOnly cookie `sh_refresh` + sessionStorage fallback).
- Login rate limiting and temporary account lockout; logout revokes the session; password reset or change revokes all sessions.
- Separate host login (email + password + email OTP). No public host registration, no role change API, host accounts protected from user-management endpoints. Host bootstrap only from server env (`HOST_EMAIL`, `HOST_PASSWORD`).
- Every protected backend route checks the role server-side (`require_resident`, `require_host`); resident tokens receive HTTP 403 on host and simulation APIs.
- Audit logging of host actions, auth events, exports and settings changes.
- CORS allow-list from `FRONTEND_ORIGIN`, `EXTRA_ORIGINS`, `ALLOW_ORIGIN_REGEX`.
- IoT ingestion requires `X-IoT-Key` in production; simulator controls are host-only.
- Secrets only in environment variables; `.env`, `.secrets/`, databases, model files and uploaded content are git-ignored.

## 1. Clone the repository

```bash
git clone https://github.com/sec25sc077-ai/smart-home-energy-monitoring-system.git
cd smart-home-energy-monitoring-system
```

## 2. Install frontend dependencies

```bash
cd frontend
npm install
cd ..
```

## 3. Install backend dependencies

Python 3.11+ (3.12 recommended):

```bash
python -m venv .venv
# Windows (Git Bash): source .venv/Scripts/activate
# Linux/macOS:        source .venv/bin/activate
.venv/Scripts/python -m pip install --upgrade pip
.venv/Scripts/python -m pip install -r backend/requirements.txt
```

(Linux/macOS: use `.venv/bin/python` instead of `.venv/Scripts/python`.)

## 4. Configure the database

Local development needs **no database setup**: with `DATABASE_URL` empty the
backend uses `backend/data/smarthome.db` (SQLite) and creates all tables on startup.

PostgreSQL (production and optional local):

```env
DATABASE_URL=postgresql://user:password@host:5432/smart_home_energy
```

- Managed: Render PostgreSQL (created by `render.yaml`; `DATABASE_URL` is injected automatically).
- Local via Docker: `docker compose up db` or use the full `docker compose up --build`.
- Manual schema: `psql "$DATABASE_URL" -f database/migrations/001_init.sql` (optional; the backend also creates missing tables itself).
- Time-series tuning (BRIN indexes / optional TimescaleDB): `database/timeseries_notes.sql`. See `database/README.md`.

## 5. Configure the email OTP provider

Copy `.env.example` → `backend/.env` (never commit it) and set:

```env
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_xxxxxxxx
EMAIL_FROM=onboarding@your-verified-domain.com
EMAIL_FROM_NAME=WattWise Smart Energy
```

Resend, SendGrid, Brevo, SMTP2GO, Mailjet and SMTP are supported — see
`docs/EMAIL_OTP.md` for variables and provider verification.

Without any provider in **development**, the backend runs a clearly separated
**email testing mode**: the OTP is written to the backend log and shown only on
the local OTP page. In **production** an unconfigured provider fails closed
(delivery recorded as `failed`, account stays unverified, sign-in blocked).

Also set the owner account (there is no host registration page):

```env
HOST_EMAIL=you@your-domain.com
HOST_PASSWORD=a-long-unique-password
HOST_NAME=Platform Owner
```

## 6. Run the application locally

Terminal 1 — backend (port **8012**):

```bash
cd backend
../.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8012
```

- Health: http://127.0.0.1:8012/health
- Interactive API docs (Swagger): http://127.0.0.1:8012/docs

Terminal 2 — frontend (port **5173**, proxies API paths to 8012):

```bash
cd frontend
npm run dev
```

Open http://localhost:5173:

- Resident: **Register** → verify OTP → sign in → `/app`.
- Host owner: **Login → Host login** (or http://localhost:5173/host/login) → email + password + OTP → `/host`.

On first startup the backend creates/updates the host owner from `HOST_EMAIL` /
`HOST_PASSWORD`, creates the "Demo Smart Home" household (45 days of labelled
DEMO history), and, when `AUTO_START_SIMULATION=true`, starts its simulation.
New registrations get 5 rooms (living room, bedroom 1, bedroom 2, kitchen,
bathroom), ESP32 nodes, PZEM/PIR/BLE sensors, a wearable band for the resident,
30 days of labelled DEMO history, a forecast and recommendations.

### Tests

```bash
cd backend
../.venv/Scripts/python -m pytest -q
```

21 backend tests cover registration and OTP (correct, incorrect, expired,
resend, cooldown, delivery failure, duplicate registration, verification
enforced), login/lockout/password reset/logout, role separation (resident cannot
call host APIs, host-only login, direct URL protection at the API level),
IoT ingestion (valid reading, invalid value, missing readings watchdog, device
disconnection, delayed sync, simultaneous rooms) and dashboard calculations
(attribution, shared split, wastage thresholds, room cards, analytics). The
frontend build check is `cd frontend && npm run build` (TypeScript + Vite).

## 7. Enable Simulation Mode

Simulation Mode is controlled from the **Host Console → Simulation Mode**.

- `AUTO_START_SIMULATION=true` (default) starts simulation for newly registered/created households; the built-in Demo Smart Home also starts in simulation.
- `SIM_TICK_SECONDS` (default 4) sets tick length; room/main readings are persisted every 4th tick (`READING_EVERY_TICKS=4`) while occupancy, BLE and device-status events are processed every tick.
- `SEED_DEMO_DATA=true` (default) seeds labelled history so charts and models work immediately. Set `false` for a clean hardware-only database.
- Hosts can start, pause, reset (re-seeds 45 days of DEMO baseline), toggle room occupancy, move residents, inject power spikes, disconnect/reconnect devices and trigger sample wastage events.
- Frontend pages refresh live via `/ws/updates` (WebSocket) and show a **DEMO DATA** badge wherever simulated data appears. The simulation writes through the same ingestion pipeline as real devices, with `source="simulation"`.

## 8. Connect ESP32 devices

Full guide: **`docs/HARDWARE.md`** (wiring, safety, firmware libraries, topics, registration, verification, troubleshooting). MQTT payloads: **`iot/mqtt/README.md`**.

Summary:

1. Flash `iot/esp32/main_meter_node/main_meter_node.ino` and `iot/esp32/room_node/room_node.ino` (ESP32 + PZEM-004T v3 + PIR + BLE scan) and `iot/esp32/ble_band/ble_band.ino` for a development band.
2. Register the devices in **Host Console → IoT Device Management** (main_meter / room_node) and assign residents' wearable IDs.
3. Publish to MQTT topics `home/{household_id}/main/energy`, `home/{household_id}/room/{room_id}/energy|occupancy|ble`, `home/{household_id}/device/{device_id}/status`.
4. Deliver to the backend either by setting `MQTT_ENABLED=true` + `MQTT_BROKER_URL` (backend subscribes) **or** by running `iot/gateway/gateway.py` on a home gateway (buffers to SQLite while offline, syncs to REST with `X-IoT-Key`, logs last successful sync). Use one path at a time.
5. Hardware readings are stored with `source="hardware"` and `is_demo=false`. For a quick MQTT test without hardware use `iot/simulation/simulate_mqtt.py`.

> Mains installation of the PZEM and CT clamp must be done by a qualified electrician. Never connect mains voltage to ESP32 pins, and never modify the utility meter.

## 9. Push updates to GitHub

```bash
git status
git add -A
git commit -m "Describe the change"
git push
```

Never commit `.env`, `backend/.env`, `.secrets/`, database files, model joblib
files or any API keys/passwords. `.gitignore` already excludes them. GitHub is
the source-code host only — GitHub Pages is not suitable for the FastAPI backend,
PostgreSQL or OTP delivery.

## 10. Deploy the frontend to Vercel

1. Import the GitHub repository in Vercel; set **Root Directory** = `frontend`.
2. Build `npm run build`, output `dist` (`frontend/vercel.json` already sets this and rewrites all non-asset routes to `/index.html`, so nested pages survive a refresh).
3. Add environment variable `VITE_API_URL=https://<your-render-backend>.onrender.com`.
4. Deploy; automatic deployments follow pushes to the production branch.
5. Set the resulting Vercel URL as `FRONTEND_ORIGIN` on Render.

Deployed instance: https://smart-home-energy-monitoring-system.vercel.app
(project `smart-home-energy-monitoring-system`, root `frontend`,
`VITE_API_URL=https://smart-home-energy-api-lt61.onrender.com`).

## 11. Deploy the backend to Render

1. Push the repository (contains `render.yaml`).
2. Render → **New → Blueprint** → select the repository → fill the prompted secrets: `HOST_EMAIL`, `HOST_PASSWORD`, `EMAIL_FROM`, `RESEND_API_KEY`, `FRONTEND_ORIGIN`.
3. Render provisions PostgreSQL `smart-home-energy-db` and the web service `smart-home-energy-api` (root `backend`, start `uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers`, health check `/health`, `SECRET_KEY` and `IOT_API_KEY` generated).
4. For a manual service use the settings in `docs/DEPLOYMENT.md` §2 Option B.
5. Production requires `IOT_API_KEY` for hardware ingestion; OTP email requires a configured provider (see §5 above).

Deployed instance: https://smart-home-energy-api-lt61.onrender.com (service
`smart-home-energy-api`, region oregon, free plan, PostgreSQL
`smart-home-energy-db`).

## 12. Verify the production application

Follow the checklist in `docs/DEPLOYMENT.md` §4: `/health` shows PostgreSQL
connected and email configured; landing page and nested routes load over HTTPS;
registration → real OTP email → verification → sign-in works; wrong/expired/resend
OTP behave correctly; host login requires password + OTP; resident accounts get
403 on host APIs; dashboards show live simulated DEMO DATA; host simulation
controls work; CSV/PDF reports download.

> **Only state that production OTP works after a real delivered email has been
> verified on the deployed backend.** Deployment URLs and live status are
> reported separately once actually deployed. On 2026-12-21 the frontend and
> backend are deployed and connected to PostgreSQL; production OTP email is not
> yet verified because no email provider is configured.

## API overview

All routes are mounted at the backend root (no `/api` prefix). Full interactive
schema: `/docs` (Swagger UI) and `/openapi.json`.

| Group | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `/auth/verify-otp`, `/auth/resend-otp`, `/auth/login`, `/auth/host/login`, `/auth/host/resend-otp`, `/auth/host/verify-otp`, `/auth/refresh`, `/auth/logout`, `/auth/forgot-password`, `/auth/reset-password`, `GET /auth/me` |
| Resident | `GET/PATCH /resident/profile`, `GET /resident/dashboard`, `/resident/energy`, `/resident/settings`, `PATCH /resident/settings`, `POST /resident/change-password`, `/resident/notifications*`, `/resident/recommendations*`, `GET /resident/reports` |
| Household | `GET /household/details`, `/household/energy`, `/household/rooms`, `/household/reports` |
| Rooms | `GET /rooms`, `/rooms/{id}`, `/rooms/{id}/energy`, `/rooms/{id}/occupancy` |
| IoT | `POST /iot/energy-reading`, `/iot/occupancy-event`, `/iot/ble-event`, `/iot/device-status` (`X-IoT-Key`) |
| Analytics | `GET /analytics/consumption`, `/analytics/predictions`, `/analytics/wastage`, `/analytics/recommendations` |
| Host (owner only) | `GET /host/dashboard`, `/host/households`, `POST/PATCH /host/households*`, `GET/POST/PATCH /host/residents*`, `GET /host/users`, `PATCH /host/users/{id}`, `GET/POST/PATCH /host/devices*`, `GET/PATCH /host/sensors*`, `GET/POST/PATCH /host/rooms*`, `GET /host/energy`, `GET/PATCH /host/wastage*`, `GET/PATCH /host/alerts*`, `GET /host/analytics`, `POST /host/analytics/retrain`, `GET /host/reports`, `GET/PATCH /host/settings`, `GET /host/audit-logs`, `GET /host/security`, `GET /host/contact-messages` |
| Simulation (host only) | `GET /simulation/status`, `POST /simulation/start`, `/pause`, `/reset`, `/occupancy`, `/resident-move`, `/power-spike`, `/disconnect`, `/trigger-wastage` |
| Public | `GET /health`, `/public/info`, `/public/stats`, `POST /public/contact` |
| WebSocket | `WS /ws/updates?token=<access token>` — events `sim_tick`, `reading`, `occupancy`, `ble`, `wastage`, `notification`, `simulation` |

## Data honesty and limitations

- Simulated rows always carry `is_demo=true` and `source="simulation"`; the UI shows **DEMO DATA** badges. Hardware rows use `source="hardware"` and `is_demo=false`.
- BLE RSSI gives an approximate room, not a precise position. Unidentified BLE sightings are not assigned to a resident.
- Main meter − sum of rooms difference is shown with its explanation (wiring losses, unmonitored circuits, accuracy, rooms without sensors).
- Forecast accuracy figures come only from real holdout metrics when XGBoost was used; the mean-baseline fallback reports none.
- Isolation Forest scores are anomaly percentiles, not probabilities of wastage.
- Savings, forecast bills and wastage costs are estimates, not guarantees.
- Host-created resident profiles have no sign-in account; residents create their own account from the registration page. Roles are never changeable through the API.
- Prototype scope: single-region Render deployment, single Uvicorn worker (simulation ticks run in-process), free tiers sleep after inactivity.

## License

Academic / prototype project. No warranty. Third-party libraries and services
(React, FastAPI, XGBoost, scikit-learn, Render, Vercel, email providers) keep
their own licenses and terms.
