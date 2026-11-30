"""Runtime-configurable risk weights and thresholds.

Defaults come from environment variables; investigators may adjust them at
runtime through /api/settings (persisted in the system_settings table and
recorded in the audit log). Validation data is used to sanity-check weights
in the model report; changing weights here does not retrain the ML models.
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.config import settings
from app.models import SystemSetting

DEFAULT_WEIGHTS = {
    "behaviour": settings.weight_behaviour,
    "graph": settings.weight_graph,
    "temporal": settings.weight_temporal,
    "identity": settings.weight_identity,
}

DEFAULT_THRESHOLDS = {
    "moderate": settings.risk_moderate,
    "high": settings.risk_high,
    "critical": settings.risk_critical,
    "alert_threshold": settings.alert_threshold,
}

SETTINGS_KEY = "risk_engine"
SIMULATION_KEY = "simulation"


def _load(db: Session, key: str) -> dict:
    row = db.get(SystemSetting, key)
    return dict(row.value) if row and isinstance(row.value, dict) else {}


def get_weights(db: Session) -> dict[str, float]:
    stored = _load(db, SETTINGS_KEY).get("weights", {})
    weights = {**DEFAULT_WEIGHTS, **{k: float(v) for k, v in stored.items() if k in DEFAULT_WEIGHTS}}
    total = sum(weights.values()) or 1.0
    return {k: round(v / total, 4) for k, v in weights.items()}


def get_thresholds(db: Session) -> dict[str, float]:
    stored = _load(db, SETTINGS_KEY).get("thresholds", {})
    merged = {**DEFAULT_THRESHOLDS, **{k: float(v) for k, v in stored.items() if k in DEFAULT_THRESHOLDS}}
    # Keep ordering sane even if a caller submits inverted thresholds.
    merged["high"] = max(merged["high"], merged["moderate"] + 1)
    merged["critical"] = max(merged["critical"], merged["high"] + 1)
    return merged


def get_simulation_interval(db: Session) -> float:
    stored = _load(db, SIMULATION_KEY).get("interval_seconds")
    try:
        return float(stored) if stored else settings.simulation_interval
    except (TypeError, ValueError):
        return settings.simulation_interval


def _save(db: Session, key: str, payload: dict) -> None:
    row = db.get(SystemSetting, key)
    if row is None:
        row = SystemSetting(key=key, value=payload)
        db.add(row)
    else:
        row.value = payload
        row.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)
    db.commit()


def update_settings(
    db: Session,
    weights: dict[str, float] | None = None,
    thresholds: dict[str, float] | None = None,
    interval: float | None = None,
) -> None:
    payload = _load(db, SETTINGS_KEY)
    if weights:
        payload["weights"] = weights
    if thresholds:
        payload["thresholds"] = thresholds
    _save(db, SETTINGS_KEY, payload)
    if interval is not None:
        _save(db, SIMULATION_KEY, {"interval_seconds": interval})


def category_for(score: float, thresholds: dict[str, float]) -> str:
    if score >= thresholds["critical"]:
        return "critical"
    if score >= thresholds["high"]:
        return "high"
    if score >= thresholds["moderate"]:
        return "moderate"
    return "low"
