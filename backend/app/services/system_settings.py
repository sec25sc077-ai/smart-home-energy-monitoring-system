"""Host-configurable system settings persisted in the database."""
from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.config import settings
from app.models import SystemSetting

ENV_DEFAULTS: dict[str, Any] = {
    "default_tariff_rate": settings.default_tariff,
    "default_monthly_budget": settings.default_monthly_budget,
    "default_wastage_power_threshold_w": settings.default_wastage_threshold_w,
    "default_wastage_duration_seconds": settings.default_wastage_duration_seconds,
    "auto_start_simulation": settings.auto_start_simulation,
    "sim_tick_seconds": settings.sim_tick_seconds,
    "login_max_attempts": settings.login_max_attempts,
    "login_lock_minutes": settings.login_lock_minutes,
}

ALLOWED_KEYS = tuple(ENV_DEFAULTS.keys())


def get_overrides(db: Session) -> dict[str, Any]:
    return {row.key: row.value_json for row in db.query(SystemSetting).all() if row.key in ENV_DEFAULTS}


def current(db: Session) -> dict[str, Any]:
    merged = dict(ENV_DEFAULTS)
    merged.update(get_overrides(db))
    return merged


def apply_runtime(values: dict[str, Any]) -> None:
    """Apply overrides to the in-process settings object."""
    settings.default_tariff = float(values.get("default_tariff_rate", ENV_DEFAULTS["default_tariff_rate"]))
    settings.default_monthly_budget = float(values.get("default_monthly_budget", ENV_DEFAULTS["default_monthly_budget"]))
    settings.default_wastage_threshold_w = float(values.get("default_wastage_power_threshold_w", ENV_DEFAULTS["default_wastage_power_threshold_w"]))
    settings.default_wastage_duration_seconds = int(values.get("default_wastage_duration_seconds", ENV_DEFAULTS["default_wastage_duration_seconds"]))
    settings.auto_start_simulation = bool(values.get("auto_start_simulation", ENV_DEFAULTS["auto_start_simulation"]))
    settings.sim_tick_seconds = float(values.get("sim_tick_seconds", ENV_DEFAULTS["sim_tick_seconds"]))
    settings.login_max_attempts = int(values.get("login_max_attempts", ENV_DEFAULTS["login_max_attempts"]))
    settings.login_lock_minutes = int(values.get("login_lock_minutes", ENV_DEFAULTS["login_lock_minutes"]))


def load_and_apply(db: Session) -> dict[str, Any]:
    values = current(db)
    apply_runtime(values)
    return values


def update(db: Session, updates: dict[str, Any], actor: str) -> dict[str, Any]:
    for key, value in updates.items():
        if key not in ENV_DEFAULTS or value is None:
            continue
        row = db.get(SystemSetting, key)
        if row is None:
            row = SystemSetting(key=key, value_json=value, updated_by=actor)
            db.add(row)
        else:
            row.value_json = value
            row.updated_by = actor
    db.commit()
    values = current(db)
    apply_runtime(values)
    return values
