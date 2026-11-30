"""Global TrustNet API entry point."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, text

from app.api import (
    accounts,
    analysis_api,
    assistant_api,
    auth,
    dashboard,
    graph_api,
    models_api,
    risk,
    settings_api,
    simulation_api,
    transactions,
    ws,
)
from app.config import settings
from app.database.db import SessionLocal, engine as db_engine, init_db
from app.ml.pipeline import get_registry
from app.models import Account, Transaction
from app.services.seed import ensure_users, seed_database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("trustnet")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting Global TrustNet (env=%s)", settings.environment)
    init_db()
    with SessionLocal() as db:
        ensure_users(db)
        registry = get_registry(db)
        logger.info("Models ready: %s", registry.status())
        accounts_count = db.query(func.count(Account.id)).scalar() or 0
        if accounts_count == 0:
            logger.info("Empty database — seeding synthetic dataset ...")
            summary = seed_database(db)
            logger.info("Seed complete: %s", summary.get("analysis", summary))
        else:
            tx_count = db.query(func.count(Transaction.id)).scalar() or 0
            logger.info("Existing dataset: %d accounts, %d transactions", accounts_count, tx_count)
    logger.info("Global TrustNet ready")
    yield
    logger.info("Shutting down Global TrustNet")


app = FastAPI(
    title="Global TrustNet",
    description=(
        "AI-powered financial crime detection and transaction intelligence prototype. "
        "All data is synthetic; scores are investigation priorities, not findings of guilt."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin, *settings.extra_origins],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(LookupError)
async def lookup_error_handler(request: Request, exc: LookupError):
    return JSONResponse(status_code=404, content={"detail": str(exc)})


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError):
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.get("/api/health", tags=["general"])
def health():
    database_ok = True
    error = None
    try:
        with db_engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:  # pragma: no cover - defensive
        database_ok = False
        error = str(exc)
    registry = get_registry()
    return {
        "status": "ok" if database_ok else "degraded",
        "service": "global-trustnet-api",
        "version": "1.0.0",
        "time": datetime.now(timezone.utc).isoformat(),
        "environment": settings.environment,
        "database": {
            "engine": "sqlite" if settings.is_sqlite else "postgresql",
            "connected": database_ok,
            "error": error,
        },
        "models": registry.status(),
        "ai": {
            "configured": settings.ai_configured,
            "model": settings.gemini_model if settings.ai_configured else None,
            "fallback": "local explanation generator",
        },
    }


app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(accounts.router)
app.include_router(transactions.router)
app.include_router(analysis_api.router)
app.include_router(risk.router)
app.include_router(graph_api.router)
app.include_router(simulation_api.router)
app.include_router(assistant_api.router)
app.include_router(models_api.router)
app.include_router(settings_api.router)
app.include_router(ws.router)
