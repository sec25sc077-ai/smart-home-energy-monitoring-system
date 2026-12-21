"""XGBoost household energy forecasting (next day and next 30 days).

Metrics are measured on a held-out, time-ordered validation tail of the
household's own daily history. They are not claimed when the model falls back
to a seasonal baseline because too little history exists.
"""
from __future__ import annotations

import logging
import math
from datetime import datetime, timedelta
from typing import Any

import numpy as np
from sqlalchemy.orm import Session
from xgboost import XGBRegressor

from app.ml.features import FORECAST_FEATURES, forecast_vector
from app.models import EnergyPrediction, EnergyReading, Household, HouseholdSettings, ModelVersion, utcnow

logger = logging.getLogger("smarthome.ml.forecast")

MODEL_NAME = "xgboost_forecast"
MODEL_VERSION = "xgboost-v1"
MIN_DAYS = 21


def daily_totals(db: Session, household_id: int, days: int = 90) -> list[tuple[datetime, float]]:
    """Return [(date_midnight, kwh)] from room-level readings, else main meter."""
    since = (utcnow() - timedelta(days=days)).replace(hour=0, minute=0, second=0, microsecond=0)
    rows = (
        db.query(EnergyReading.ts, EnergyReading.energy_kwh, EnergyReading.room_id)
        .filter(EnergyReading.household_id == household_id, EnergyReading.ts >= since)
        .all()
    )
    daily_rooms: dict[datetime, float] = {}
    daily_main: dict[datetime, float] = {}
    for ts, kwh, room_id in rows:
        key = ts.replace(hour=0, minute=0, second=0, microsecond=0)
        if room_id is None:
            daily_main[key] = daily_main.get(key, 0.0) + float(kwh)
        else:
            daily_rooms[key] = daily_rooms.get(key, 0.0) + float(kwh)
    source = daily_rooms if daily_rooms else daily_main
    today = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    return [(today - timedelta(days=offset), float(source.get(today - timedelta(days=offset), 0.0))) for offset in range(days - 1, 0, -1)]


def _rows_to_xy(series: list[tuple[datetime, float]]) -> tuple[np.ndarray, np.ndarray]:
    values = [v for _, v in series]
    x: list[list[float]] = []
    y: list[float] = []
    for index in range(14, len(series)):
        day, target = series[index]
        x.append(forecast_vector(values[:index], day))
        y.append(target)
    return np.asarray(x, dtype=float), np.asarray(y, dtype=float)


def _metrics(actual: np.ndarray, predicted: np.ndarray) -> dict[str, float]:
    if len(actual) == 0:
        return {}
    errors = actual - predicted
    mae = float(np.mean(np.abs(errors)))
    rmse = float(np.sqrt(np.mean(errors**2)))
    nonzero = np.abs(actual) > 1e-6
    mape = float(np.mean(np.abs(errors[nonzero] / actual[nonzero])) * 100.0) if nonzero.any() else 0.0
    return {
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
        "mape_pct": round(mape, 2),
        "validation_days": int(len(actual)),
    }


def _fit_xgb(x: np.ndarray, y: np.ndarray) -> XGBRegressor:
    model = XGBRegressor(
        n_estimators=220,
        max_depth=4,
        learning_rate=0.05,
        subsample=0.9,
        colsample_bytree=0.9,
        reg_lambda=1.0,
        objective="reg:squarederror",
        random_state=42,
        n_jobs=1,
    )
    model.fit(x, y)
    return model


def forecast_household(db: Session, household: Household, force_retrain: bool = False) -> dict[str, Any]:
    """Train on the household's daily history and store fresh predictions."""
    hs: HouseholdSettings | None = household.settings
    tariff = hs.tariff_rate if hs else 7.5
    series = daily_totals(db, household.id, days=90)
    nonzero_days = [v for _, v in series if v > 0.01]
    result: dict[str, Any] = {"household_id": household.id, "predicted_daily_kwh": 0.0, "method": "insufficient_data"}

    x, y = _rows_to_xy(series)
    if len(y) < 7 or len(nonzero_days) < 7:
        # Seasonal baseline fallback: mean of available days (never presented as XGBoost).
        if nonzero_days:
            baseline = float(np.mean(nonzero_days[-14:]))
            method = "mean_baseline"
            horizon_vals = [baseline] * 30
            metrics: dict[str, float] = {}
        else:
            return result
        model = None
    else:
        split = max(int(len(y) * 0.8), len(y) - 10)
        split = min(max(split, 1), len(y) - 1)
        x_train, y_train = x[:split], y[:split]
        x_val, y_val = x[split:], y[split:]
        probe = _fit_xgb(x_train, y_train)
        val_pred = np.clip(probe.predict(x_val), 0, None)
        metrics = _metrics(y_val, val_pred)
        model = _fit_xgb(x, y)
        method = "xgboost"
        history = [v for _, v in series]
        horizon_vals: list[float] = []
        today = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
        for step in range(1, 31):
            target = today + timedelta(days=step)
            vec = np.asarray([forecast_vector(history, target)], dtype=float)
            pred = float(max(model.predict(vec)[0], 0.0))
            horizon_vals.append(pred)
            history.append(pred)

    today = utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    mae = metrics.get("mae") if method == "xgboost" else None
    margin = 1.28 * float(mae) if mae is not None else None
    daily = horizon_vals[0]
    monthly = float(sum(horizon_vals))

    # Keep the latest forecast for each horizon only.
    db.query(EnergyPrediction).filter(EnergyPrediction.household_id == household.id).delete()
    db.add(
        EnergyPrediction(
            household_id=household.id,
            horizon="daily",
            target_date=today + timedelta(days=1),
            predicted_kwh=round(daily, 4),
            lower_kwh=round(max(daily - margin, 0.0), 4) if margin is not None else None,
            upper_kwh=round(daily + margin, 4) if margin is not None else None,
            predicted_cost=round(daily * tariff, 2),
            mae=metrics.get("mae"),
            rmse=metrics.get("rmse"),
            mape=metrics.get("mape_pct"),
            model_version=MODEL_VERSION if method == "xgboost" else "baseline-v1",
            method=method,
        )
    )
    for step in range(1, 8):
        day_value = horizon_vals[step - 1]
        db.add(
            EnergyPrediction(
                household_id=household.id,
                horizon="daily_forecast",
                target_date=today + timedelta(days=step),
                predicted_kwh=round(day_value, 4),
                lower_kwh=round(max(day_value - margin, 0.0), 4) if margin is not None else None,
                upper_kwh=round(day_value + margin, 4) if margin is not None else None,
                predicted_cost=round(day_value * tariff, 2),
                mae=metrics.get("mae"),
                rmse=metrics.get("rmse"),
                mape=metrics.get("mape_pct"),
                model_version=MODEL_VERSION if method == "xgboost" else "baseline-v1",
                method=method,
            )
        )
    db.add(
        EnergyPrediction(
            household_id=household.id,
            horizon="monthly",
            target_date=today + timedelta(days=30),
            predicted_kwh=round(monthly, 3),
            lower_kwh=round(max(monthly - (margin * math.sqrt(30) if margin is not None else 0), 0.0), 3) if margin is not None else None,
            upper_kwh=round(monthly + (margin * math.sqrt(30) if margin is not None else 0), 3) if margin is not None else None,
            predicted_cost=round(monthly * tariff, 2),
            mae=metrics.get("mae"),
            rmse=metrics.get("rmse"),
            mape=metrics.get("mape_pct"),
            model_version=MODEL_VERSION if method == "xgboost" else "baseline-v1",
            method=method,
        )
    )
    db.commit()

    if method == "xgboost":
        for row in db.query(ModelVersion).filter(ModelVersion.name == MODEL_NAME, ModelVersion.is_active.is_(True)).all():
            row.is_active = False
        db.add(
            ModelVersion(
                name=MODEL_NAME,
                version=MODEL_VERSION,
                model_type="XGBRegressor (xgboost)",
                rows=int(len(y)),
                training_source="household_daily_history",
                metrics_json=metrics,
                params_json={"n_estimators": 220, "max_depth": 4, "learning_rate": 0.05, "features": FORECAST_FEATURES},
                artifact_path="",
                is_active=True,
            )
        )
        db.commit()

    result = {
        "household_id": household.id,
        "method": method,
        "predicted_daily_kwh": round(daily, 3),
        "predicted_monthly_kwh": round(monthly, 3),
        "predicted_daily_cost": round(daily * tariff, 2),
        "predicted_monthly_cost": round(monthly * tariff, 2),
        "metrics": metrics,
        "trained_at": utcnow().isoformat(),
        "training_days": len(series),
    }
    return result


def forecast_payload(db: Session, household: Household) -> dict[str, Any]:
    daily = (
        db.query(EnergyPrediction)
        .filter(EnergyPrediction.household_id == household.id, EnergyPrediction.horizon == "daily")
        .order_by(EnergyPrediction.created_at.desc())
        .first()
    )
    monthly = (
        db.query(EnergyPrediction)
        .filter(EnergyPrediction.household_id == household.id, EnergyPrediction.horizon == "monthly")
        .order_by(EnergyPrediction.created_at.desc())
        .first()
    )
    if daily is None or monthly is None:
        forecast_household(db, household)
        daily = (
            db.query(EnergyPrediction)
            .filter(EnergyPrediction.household_id == household.id, EnergyPrediction.horizon == "daily")
            .order_by(EnergyPrediction.created_at.desc())
            .first()
        )
        monthly = (
            db.query(EnergyPrediction)
            .filter(EnergyPrediction.household_id == household.id, EnergyPrediction.horizon == "monthly")
            .order_by(EnergyPrediction.created_at.desc())
            .first()
        )

    def _out(p: EnergyPrediction | None) -> dict[str, Any] | None:
        if p is None:
            return None
        return {
            "horizon": p.horizon,
            "target_date": p.target_date.isoformat(),
            "predicted_kwh": p.predicted_kwh,
            "lower_kwh": p.lower_kwh,
            "upper_kwh": p.upper_kwh,
            "predicted_cost": p.predicted_cost,
            "mae": p.mae,
            "rmse": p.rmse,
            "mape_pct": p.mape,
            "model_version": p.model_version,
            "method": p.method,
            "created_at": p.created_at.isoformat(),
        }

    next_days = (
        db.query(EnergyPrediction)
        .filter(EnergyPrediction.household_id == household.id, EnergyPrediction.horizon == "daily_forecast")
        .order_by(EnergyPrediction.target_date.asc())
        .all()
    )

    def _curve(p: EnergyPrediction) -> dict[str, Any]:
        return {
            "date": p.target_date.date().isoformat(),
            "predicted_kwh": p.predicted_kwh,
            "lower_kwh": p.lower_kwh,
            "upper_kwh": p.upper_kwh,
            "predicted_cost": p.predicted_cost,
        }

    return {
        "daily": _out(daily),
        "monthly": _out(monthly),
        "next_7_days": [_curve(p) for p in next_days],
        "disclosure": (
            "Predictions come from XGBoost trained on this household's daily history. "
            "Error figures are measured on a time-ordered holdout tail, not a guarantee. "
            "Method 'mean_baseline' means history was too short for XGBoost."
        ),
    }
