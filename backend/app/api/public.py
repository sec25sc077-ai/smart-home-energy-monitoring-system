"""Public endpoints: health check, contact form, public status flags."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.config import settings
from app.core.rate_limit import check_rate_limit
from app.core.security import client_ip
from app.database.db import engine, get_db
from app.ml.anomaly import anomaly_model_status
from app.models import ContactMessage, Household, Room
from app.schemas.schemas import ContactRequest
from app.services.mqtt_bridge import mqtt_status

router = APIRouter(tags=["public"])


@router.get("/health")
def health(db: Session = Depends(get_db)):
    database_ok = True
    error = None
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001
        database_ok = False
        error = str(exc)[:200]
    model = anomaly_model_status()
    return {
        "status": "ok" if database_ok else "degraded",
        "service": "smart-home-energy-api",
        "version": "1.0.0",
        "time": datetime.now(timezone.utc).isoformat(),
        "environment": settings.environment,
        "database": {"engine": "sqlite" if settings.is_sqlite else "postgresql", "connected": database_ok, "error": error},
        "email": {"configured": settings.email_configured, "provider": settings.email_provider},
        "iot": {"api_key_required": bool(settings.iot_api_key), "mqtt": mqtt_status()},
        "ml": {"anomaly_model_trained": "trained_at" in (model or {})},
    }


@router.get("/public/info")
def public_info():
    return {
        "name": "WattWise Smart Energy",
        "config": settings.public_config(),
        "features": {
            "email_otp": settings.email_configured,
            "dev_email_mode": settings.expose_development_codes,
            "mqtt": settings.mqtt_enabled,
        },
    }


@router.post("/public/contact", status_code=201)
def contact(payload: ContactRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    check_rate_limit(f"contact:{ip}", 5, 3600)
    message = ContactMessage(
        name=payload.name.strip(),
        email=str(payload.email).lower().strip(),
        subject=payload.subject.strip()[:160],
        message=payload.message.strip(),
    )
    db.add(message)
    db.commit()
    db.refresh(message)
    return {"message": "Thank you. Your message has been received. The project team will reply by email.", "id": message.id}


@router.get("/public/stats")
def public_stats(db: Session = Depends(get_db)):
    """High-level demo counters for the landing page. No private data."""
    households = db.query(func.count(Household.id)).filter(Household.is_active.is_(True)).scalar() or 0
    rooms = db.query(func.count(Room.id)).filter(Room.is_active.is_(True)).scalar() or 0
    return {"households": int(households), "rooms": int(rooms)}
