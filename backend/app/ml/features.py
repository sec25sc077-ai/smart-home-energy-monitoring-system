"""Feature engineering shared by the anomaly detector and forecaster."""
from __future__ import annotations

import math
from datetime import datetime
from typing import Iterable

import numpy as np

ANOMALY_FEATURES = [
    "power_w",
    "log_power",
    "power_ratio",
    "hour_sin",
    "hour_cos",
    "dow_sin",
    "dow_cos",
    "is_weekend",
    "is_night",
]

FORECAST_FEATURES = [
    "lag_1",
    "lag_2",
    "lag_3",
    "lag_7",
    "roll_mean_7",
    "roll_mean_14",
    "dow_sin",
    "dow_cos",
    "is_weekend",
    "day_of_month",
]


def is_night(ts: datetime, night_start: int = 22, night_end: int = 6) -> bool:
    hour = ts.hour
    if night_start <= night_end:
        return night_start <= hour < night_end
    return hour >= night_start or hour < night_end


def anomaly_vector(
    power_w: float,
    ts: datetime,
    room_mean_power: float,
    *,
    night_start: int = 22,
    night_end: int = 6,
) -> list[float]:
    power = max(float(power_w), 0.0)
    ratio = min(power / (max(room_mean_power, 0.0) + 10.0), 25.0)
    dow = ts.weekday()
    hour_angle = 2 * math.pi * (ts.hour + ts.minute / 60.0) / 24.0
    dow_angle = 2 * math.pi * dow / 7.0
    return [
        power,
        math.log1p(power),
        ratio,
        math.sin(hour_angle),
        math.cos(hour_angle),
        math.sin(dow_angle),
        math.cos(dow_angle),
        1.0 if dow >= 5 else 0.0,
        1.0 if is_night(ts, night_start, night_end) else 0.0,
    ]


def forecast_vector(history: Iterable[float], target_date: datetime) -> list[float]:
    """Build the XGBoost feature row from prior daily kWh values (oldest first)."""
    values = list(history)
    if not values:
        values = [0.0]
    last = float(values[-1])

    def at_back(index: int) -> float:
        return float(values[-index]) if len(values) >= index else last

    window7 = values[-7:]
    window14 = values[-14:]
    dow = target_date.weekday()
    angle = 2 * math.pi * dow / 7.0
    return [
        at_back(1),
        at_back(2),
        at_back(3),
        at_back(7),
        float(np.mean(window7)),
        float(np.mean(window14)),
        math.sin(angle),
        math.cos(angle),
        1.0 if dow >= 5 else 0.0,
        float(target_date.day),
    ]


def synthetic_anomaly_matrix(n: int = 1800, seed: int = 42) -> np.ndarray:
    """Realistic normal household operating envelope used only when no device
    history exists yet. Labelled as synthetic_baseline in model metadata."""
    rng = np.random.default_rng(seed)
    rows: list[list[float]] = []
    for _ in range(n):
        hour = float(rng.uniform(0, 24))
        hour_i = int(hour)
        # Typical diurnal envelope (W): low at night, moderate morning/evening peaks.
        if 0 <= hour_i < 6:
            base = rng.uniform(20, 140)
        elif 6 <= hour_i < 9:
            base = rng.uniform(220, 900)
        elif 9 <= hour_i < 17:
            base = rng.uniform(140, 650)
        elif 17 <= hour_i < 22:
            base = rng.uniform(380, 1700)
        else:
            base = rng.uniform(60, 380)
        power = float(max(0.0, base * rng.lognormal(0.0, 0.22)))
        ts = datetime(2026, 1, 5) + __import__("datetime").timedelta(hours=hour, days=int(rng.integers(0, 28)))
        mean_power = 420.0
        rows.append(anomaly_vector(power, ts, mean_power))
    return np.asarray(rows, dtype=float)
