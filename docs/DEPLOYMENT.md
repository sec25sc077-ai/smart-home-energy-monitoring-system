# Deployment guide — Vercel (frontend) + Render (backend + PostgreSQL)

Architecture:

```
Browser ──HTTPS──▶ Vercel (React/Vite static build, SPA rewrites)
   │
   └──HTTPS/WSS──▶ Render Web Service (FastAPI + Uvicorn, Dockerfile or Python runtime)
                       │
                       └──▶ Render PostgreSQL (managed, private network)
```

Secrets live only in the Render Environment tab (backend) and Vercel project
settings (frontend build variable). Nothing secret is committed.

## Live deployment (checked 2026-12-21)

| Item | Value |
|---|---|
| Frontend | https://smart-home-energy-monitoring-system.vercel.app |
| Backend | https://smart-home-energy-api-lt61.onrender.com |
| Backend project | Render service `smart-home-energy-api` (region oregon, free plan) |
| Database | Render PostgreSQL `smart-home-energy-db` (same region, internal URL) |
| Frontend project | Vercel `smart-home-energy-monitoring-system`, root `frontend`, `VITE_API_URL` set at build time |
| Source | https://github.com/sec25sc077-ai/smart-home-energy-monitoring-system |

Verified: `/health` shows `database.engine: postgresql`, `connected: true`, and
`email.configured: false`; `/public/stats` shows the demo household and rooms;
the landing page and nested routes (`/host/login`, `/app`) return the app over
HTTPS on refresh; CORS allows the Vercel origin and rejects other origins.

Not yet configured: the email OTP provider (`RESEND_API_KEY`, `EMAIL_FROM`).
Production fails closed until it is set, so register/login OTP email is not
verified yet. `FRONTEND_ORIGIN` is set to the Vercel production URL.

## 1. GitHub repository

```bash
git add -A
git commit -m "Build WattWise smart home energy monitoring full-stack prototype"
git remote add origin https://github.com/<OWNER>/smart-home-energy-monitoring-system.git
git push -u origin main
```

The repository root already contains `render.yaml`. The frontend has
`frontend/vercel.json` with SPA rewrites so refreshing `/app/rooms` or `/host/ml`
does not 404.

## 2. Backend on Render

### Option A — Blueprint (render.yaml)

1. Render Dashboard → **New → Blueprint** → select the repository.
2. Render creates the database `smart-home-energy-db` and web service
   `smart-home-energy-api` (root directory `backend`, health check `/health`).
3. Fill the `sync: false` variables when prompted:
   - `HOST_EMAIL` — owner email used for host sign-in (no public host registration).
   - `HOST_PASSWORD` — strong unique password (not reused anywhere else).
   - `EMAIL_FROM` — verified sender address at your email provider.
   - `RESEND_API_KEY` — API key from Resend (or switch `EMAIL_PROVIDER` and add
     another provider's key; see `docs/EMAIL_OTP.md`).
   - `FRONTEND_ORIGIN` — the Vercel production URL, e.g. `https://your-app.vercel.app`.
4. Render generates `SECRET_KEY` and `IOT_API_KEY` automatically. View the
   generated `IOT_API_KEY` in the service's Environment tab only when you need to
   configure hardware/gateway.
5. Deploy and wait for the health check to pass.

### Option B — Manual web service

| Setting | Value |
|---|---|
| Type | Web Service |
| Runtime | Python 3 (or Docker with `backend/Dockerfile`) |
| Root directory | `backend` |
| Build command | `pip install --upgrade pip && pip install -r requirements.txt` |
| Start command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers` |
| Health check path | `/health` |
| Instance | Free or Starter (XGBoost/scikit-learn need ~512 MB; first model training is CPU-heavy) |

Create a Render PostgreSQL instance, then add environment variables from
`.env.example` (at minimum `DATABASE_URL` from the database's Internal
Connection String, `ENVIRONMENT=production`, `SECRET_KEY`, `HOST_EMAIL`,
`HOST_PASSWORD`, `IOT_API_KEY`, `FRONTEND_ORIGIN`, `ALLOW_ORIGIN_REGEX`, email
provider variables). Use the internal database URL for lower latency.

Notes:

- The backend runs `Base.metadata.create_all` on startup, so a fresh database is
  initialised automatically. To provision manually instead, run
  `psql "$DATABASE_URL" -f database/migrations/001_init.sql`.
- Do not run multiple Uvicorn workers with Simulation Mode ticking in more than
  one process unless you accept duplicate simulation ticks; one worker is correct
  for this prototype.
- Free Render services sleep after inactivity and cold-start in ~50 s; the first
  request in the browser can therefore take a moment. Dashboard WebSockets
  reconnect automatically.

## 3. Frontend on Vercel

1. Vercel Dashboard → **Add New → Project** → import the same GitHub repository.
2. Configure:
   - **Root Directory**: `frontend`
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build` (from `frontend/vercel.json`)
   - **Output Directory**: `dist`
   - **Install Command**: `npm ci`
3. Environment variable (Production and Preview):
   - `VITE_API_URL` = `https://<your-render-service>.onrender.com` (no trailing slash).
4. Deploy. Vercel gives a URL such as `https://smart-home-energy.vercel.app`.
5. Go back to Render → backend Environment → set `FRONTEND_ORIGIN` to that URL
   (and redeploy). Preview deployments are already allowed by
   `ALLOW_ORIGIN_REGEX=https://[a-z0-9-]+\.vercel\.app`; if your preview URLs use a
   different pattern, update the regex or add the exact URL to `EXTRA_ORIGINS`.
6. Pushes to the production branch auto-deploy both Vercel and Render.

### Cookies and CORS notes

- Access tokens are short-lived (30 min) and kept in memory only. Refresh tokens
  rotate, are stored hashed server-side, and are sent as an HttpOnly cookie
  (`sh_refresh`, `Path=/auth`, `SameSite=None; Secure` in production) with a
  sessionStorage fallback for browsers that block cross-site cookies.
- `FRONTEND_ORIGIN` must match the Vercel origin exactly (scheme + host, no path).
- The frontend uses `VITE_API_URL` at build time — after changing it in Vercel you
  must trigger a new deployment.

## 4. Production verification

Run these checks against the deployed URLs and only report what you actually saw:

1. `GET https://<backend>/health` → `status: "ok"`, `database.connected: true`,
   `database.engine: "postgresql"`, `email.configured: true`, `environment: "production"`.
2. Open `https://<frontend>` → landing page loads; refresh `/login` → no 404.
3. Register a new household with a real email → OTP email arrives → verify →
   sign in → overview loads with DEMO DATA labels and live simulation ticks.
4. Wrong OTP ×5, expired OTP, resend cooldown → correct messages.
5. Host login at `/host/login` with `HOST_EMAIL`/`HOST_PASSWORD` + emailed OTP.
6. As resident, open `/host` directly → redirected/denied; call a host API with the
   resident token → HTTP 403.
7. Host Console → Simulation Mode → pause/start/trigger wastage/disconnect device.
8. Host Console → Reports → download CSV and PDF.
9. Browser dev tools → Application → Cookies: `sh_refresh` is HttpOnly + Secure;
   no tokens appear in localStorage.

## 5. Troubleshooting

| Symptom | Fix |
|---|---|
| Browser CORS error | `FRONTEND_ORIGIN` must equal the frontend origin exactly; check `EXTRA_ORIGINS` / `ALLOW_ORIGIN_REGEX`; redeploy backend after changing env |
| Frontend calls `http://localhost:8012` in production | `VITE_API_URL` was missing at build time — set it in Vercel and redeploy |
| 404 on refresh of a nested route | `frontend/vercel.json` rewrites missing; ensure Root Directory is `frontend` |
| `/health` shows `database.connected: false` | `DATABASE_URL` wrong or database unavailable; use the Render internal connection string; check the database is in the same region |
| Backend crashes on boot on Render | Check logs for missing env / `libgomp` (Dockerfile installs it; Python runtime includes it via wheels). Ensure `host: 0.0.0.0` and `--port $PORT` |
| OTP email not delivered | See `docs/EMAIL_OTP.md`; `/health` `email.configured` must be true; verify sender/domain at provider |
| Host login says host account missing | `HOST_EMAIL`/`HOST_PASSWORD` not set, or the service was not restarted after changing them |
| WebSocket “Offline” chip | Some proxies block WS; the app falls back to polling-style reloads on HTTP actions. Check Render logs and browser console; `wss://` is used automatically on HTTPS |
| Free instance slow first load | Render free spins down; retry after ~50 s or upgrade the instance |
| Simulation data too large / DB limits | Lower `SIM_TICK_SECONDS` frequency (increase value), set `SEED_DEMO_DATA=false` for clean hardware-only DBs, or disable simulation on inactive households |
| `IoT ingestion is not configured` (503) in production | Set `IOT_API_KEY` on the backend and send it as `X-IoT-Key` |

## 6. Rotating secrets

- `SECRET_KEY`: rotate in Render and redeploy (invalidates access tokens, OTP
  hashes and sessions; users must sign in again).
- `HOST_PASSWORD`: change in Render env, redeploy. Host sessions are not
  automatically revoked by a password change in env; ask the owner to sign out
  (session refresh still validates the host email from env).
- `IOT_API_KEY`: rotate in Render, update gateway/ESP32 configuration.
- Email provider keys: rotate at the provider, update Render env, redeploy.

Never print secret values in chat, screenshots, issues or commits.
