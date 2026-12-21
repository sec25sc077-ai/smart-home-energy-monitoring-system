"""Smart Home Energy Monitoring and Intelligent Wastage Detection API."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app.api import analytics, auth, host, household, iot, public, resident, rooms, simulation_api, ws
from app.config import settings
from app.database.db import SessionLocal, init_db
from app.services import mqtt_bridge, simulation, system_settings
from app.services.realtime import hub
from app.services.seed import bootstrap_database

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("smarthome")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting Smart Home Energy API (env=%s)", settings.environment)
    last_error: Exception | None = None
    for attempt in range(1, 6):
        try:
            init_db()
            last_error = None
            break
        except Exception as exc:  # noqa: BLE001 - keep the app alive during temporary DB outages
            last_error = exc
            logger.error("Database not ready (attempt %s/5): %s", attempt, exc)
            await asyncio.sleep(min(2 * attempt, 8))
    if last_error is None:
        db = SessionLocal()
        try:
            system_settings.load_and_apply(db)
            result = bootstrap_database(db)
            logger.info("Bootstrap complete: demo household=%s, anomaly model rows=%s", result.get("demo_household_id"), (result.get("anomaly_model") or {}).get("rows"))
        except Exception:  # noqa: BLE001
            logger.exception("Bootstrap failed; API will start in degraded mode")
            db.rollback()
        finally:
            db.close()
    else:
        logger.error("Starting without a database connection; endpoints will report 503 until it recovers")

    hub.bind_loop(asyncio.get_running_loop())
    mqtt_bridge.start_mqtt()
    sim_task: asyncio.Task | None = None
    if settings.auto_start_simulation or True:
        # The loop only wakes households whose simulation_status == 'running'.
        sim_task = asyncio.create_task(simulation.simulation_loop())
    logger.info("Smart Home Energy API ready")
    try:
        yield
    finally:
        if sim_task is not None:
            sim_task.cancel()
            try:
                await sim_task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass
        mqtt_bridge.stop_mqtt()
        logger.info("Smart Home Energy API stopped")


app = FastAPI(
    title="Smart Home Energy Monitoring & Intelligent Wastage Detection API",
    description=(
        "IoT smart-home energy monitoring prototype: room-wise consumption, BLE wearable identification, "
        "PIR occupancy, Isolation Forest anomaly detection, XGBoost forecasting, wastage detection, alerts "
        "and energy-saving recommendations. Simulated rows are labelled DEMO DATA (is_demo=true)."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin, *settings.extra_origins],
    allow_origin_regex=settings.allow_origin_regex or None,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Retry-After", "X-Host-Challenge"],
)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    messages = []
    for error in errors[:6]:
        loc = ".".join(str(part) for part in error.get("loc", []) if part not in ("body", "query", "path"))
        message = error.get("msg", "Invalid value")
        message = message.replace("Value error, ", "")
        messages.append(f"{loc}: {message}" if loc else message)
    detail = messages[0] if messages else "Invalid request data."
    return JSONResponse(status_code=422, content={"detail": detail, "errors": messages})


@app.exception_handler(SQLAlchemyError)
async def db_error_handler(request: Request, exc: SQLAlchemyError):
    logger.exception("Database error on %s %s", request.method, request.url.path)
    status = 503 if isinstance(exc, OperationalError) else 500
    detail = "The database is temporarily unavailable. Please try again shortly." if status == 503 else "A database error occurred. Please try again."
    return JSONResponse(status_code=status, content={"detail": detail})


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "An unexpected server error occurred. Please try again."})


@app.get("/", include_in_schema=False)
def root():
    return {
        "service": "Smart Home Energy Monitoring & Intelligent Wastage Detection API",
        "version": "1.0.0",
        "docs": "/docs",
        "health": "/health",
    }


app.include_router(public.router)
app.include_router(auth.router)
app.include_router(resident.router)
app.include_router(household.router)
app.include_router(rooms.router)
app.include_router(iot.router)
app.include_router(analytics.router)
app.include_router(host.router)
app.include_router(simulation_api.router)
app.include_router(ws.router)
