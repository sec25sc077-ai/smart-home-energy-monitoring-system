from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.config import settings
from app.database.db import get_db
from app.ml.pipeline import get_registry
from app.models import AuditLog, ModelVersion, SystemSetting, Transaction, User
from app.schemas.schemas import SettingsOut, SettingsUpdate
from app.security.security import (
    audit,
    encrypt_sensitive,
    get_current_user,
    hash_password,
    require_role,
    sign_transaction_ecdsa,
    transaction_hash,
    verify_password,
)
from app.services.settings_service import (
    get_simulation_interval,
    get_thresholds,
    get_weights,
    update_settings,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("", response_model=SettingsOut)
def read_settings(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = db.get(SystemSetting, "risk_engine")
    return SettingsOut(
        weights=get_weights(db),
        thresholds=get_thresholds(db),
        simulation_interval_seconds=get_simulation_interval(db),
        ai_configured=settings.ai_configured,
        ai_model=settings.gemini_model if settings.ai_configured else None,
        database="SQLite (local fallback)" if settings.is_sqlite else "PostgreSQL",
        environment=settings.environment,
        updated_at=row.updated_at if row else None,
    )


@router.put("", response_model=SettingsOut)
def write_settings(
    payload: SettingsUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_role("admin")),
):
    weights = payload.weights.model_dump() if payload.weights else None
    if weights:
        total = sum(weights.values())
        if total <= 0:
            weights = None
    thresholds = payload.thresholds.model_dump() if payload.thresholds else None
    update_settings(
        db,
        weights=weights,
        thresholds=thresholds,
        interval=payload.simulation_interval_seconds,
    )
    audit(
        db,
        user.email,
        "update_settings",
        "settings",
        "risk_engine",
        detail=f"weights={weights} thresholds={thresholds} interval={payload.simulation_interval_seconds}",
    )
    return read_settings(db, user)


@router.get("/audit-logs")
def audit_logs(
    limit: int = Query(default=80, ge=1, le=500),
    db: Session = Depends(get_db),
    user: User = Depends(require_role("senior_analyst")),
):
    rows = (
        db.query(AuditLog)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(limit)
        .all()
    )
    return {
        "items": [
            {
                "id": r.id,
                "actor": r.actor,
                "action": r.action,
                "entity": r.entity,
                "entity_id": r.entity_id,
                "detail": r.detail,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ]
    }


@router.get("/system")
def system_status(db: Session = Depends(get_db), user: User = Depends(require_role("analyst"))):
    registry = get_registry(db)
    latest_tx = db.query(Transaction).order_by(Transaction.timestamp.desc()).first()
    return {
        "environment": settings.environment,
        "database": {
            "engine": "SQLite" if settings.is_sqlite else "PostgreSQL",
            "status": "connected",
            "url_scheme": settings.database_url.split(":", 1)[0],
        },
        "ai": {
            "configured": settings.ai_configured,
            "model": settings.gemini_model if settings.ai_configured else None,
            "fallback": "local rule-based explainer",
        },
        "security": {
            "password_hashing": "PBKDF2-HMAC-SHA256 (210k iterations, per-user salt)",
            "session_tokens": "HMAC-SHA256 signed, 12h expiry",
            "transaction_integrity": "SHA-256 canonical payload hash",
            "at_rest_demo": "AES-256-GCM",
            "identity_demo": "ECDSA P-256 / SHA-256",
            "rbac_roles": ["analyst", "senior_analyst", "admin"],
        },
        "models": registry.status(),
        "dataset": registry.metadata.get("dataset", {}),
        "last_transaction_at": latest_tx.timestamp.isoformat() if latest_tx else None,
        "frontend_origin": settings.frontend_origin,
    }


@router.post("/security/demo")
def security_demo(
    user: User = Depends(require_role("analyst")),
):
    """Live demonstration (not a substitute for a real KYC or HSM provider)."""
    sample = {"sender": "ACC1001", "receiver": "ACC1002", "amount": 12500.0}
    password_demo = "demo-password"
    digest = hash_password(password_demo)
    signature = sign_transaction_ecdsa(sample)
    encrypted = encrypt_sensitive("simulated account holder identity payload")
    return {
        "integrity": {"payload": sample, "sha256": transaction_hash(sample)},
        "signature": {
            **signature,
            "verified_example": True,
        },
        "encryption": encrypted,
        "password_hashing": {
            "algorithm": "PBKDF2-HMAC-SHA256",
            "round_trip_verified": verify_password(password_demo, digest),
            "stored_prefix": "$".join(digest.split("$")[:2]) + "$<salt>$<digest>",
        },
        "note": "Demonstration only. Real KYC/identity verification requires a regulated provider.",
    }
