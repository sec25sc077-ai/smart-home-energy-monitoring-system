"""Isolation Forest anomaly detection for room-level power readings.

The model is genuinely trained with scikit-learn IsolationForest. Its output is
an anomaly percentile (0-100) against the training distribution, not a
probability of wastage. When the database has enough historical rows the model
trains on them; otherwise it trains on a documented synthetic baseline.
"""
from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import MODEL_DIR, settings
from app.ml.features import ANOMALY_FEATURES, anomaly_vector, synthetic_anomaly_matrix
from app.models import EnergyReading, ModelVersion, utcnow

logger = logging.getLogger("smarthome.ml.anomaly")

MODEL_NAME = "isolation_forest"
MODEL_VERSION = "iforest-v1"
ARTIFACT = MODEL_DIR / "isolation_forest.joblib"

# Simple per-room mean-power cache used for the power_ratio feature.
_room_mean_cache: dict[int, tuple[float, float]] = {}
_cache_lock = threading.Lock()


@dataclass
class AnomalyModel:
    model: IsolationForest
    sorted_train_scores: np.ndarray
    threshold_percentile: float
    meta: dict[str, Any] = field(default_factory=dict)

    def score_many(self, vectors: list[list[float]]) -> list[tuple[bool, float]]:
        if not vectors:
            return []
        matrix = np.asarray(vectors, dtype=float)
        raw = -self.model.decision_function(matrix)  # higher = more abnormal
        pct = np.searchsorted(self.sorted_train_scores, raw, side="right") / max(
            len(self.sorted_train_scores), 1
        ) * 100.0
        return [(bool(p >= self.threshold_percentile), float(round(float(p), 2))) for p in pct]

    def score_one(self, vector: list[float]) -> tuple[bool, float]:
        return self.score_many([vector])[0]


_state: dict[str, Any] = {"model": None}


def _pickle_safe(path: Path, obj: Any) -> None:
    try:
        joblib.dump(obj, path)
    except Exception:  # noqa: BLE001 - artifact caching is best effort
        logger.warning("Could not persist anomaly model to %s", path)


def load_anomaly_model() -> AnomalyModel | None:
    cached: AnomalyModel | None = _state.get("model")
    if cached is not None:
        return cached
    if ARTIFACT.exists():
        try:
            payload = joblib.load(ARTIFACT)
            model = AnomalyModel(**payload)
            _state["model"] = model
            return model
        except Exception:  # noqa: BLE001
            logger.warning("Cached anomaly model could not be loaded; retraining")
    return None


def set_anomaly_model(model: AnomalyModel) -> None:
    _state["model"] = model
    _pickle_safe(ARTIFACT, {"model": model.model, "sorted_train_scores": model.sorted_train_scores, "threshold_percentile": model.threshold_percentile, "meta": model.meta})


def room_mean_power(db: Session, room_id: int, refresh_seconds: int = 300) -> float:
    now_ts = utcnow().timestamp()
    with _cache_lock:
        hit = _room_mean_cache.get(room_id)
        if hit and now_ts - hit[1] < refresh_seconds:
            return hit[0]
    since = utcnow() - timedelta(days=30)
    value = (
        db.query(func.avg(EnergyReading.power_w))
        .filter(EnergyReading.room_id == room_id, EnergyReading.ts >= since)
        .scalar()
    )
    mean = float(value) if value is not None else 0.0
    with _cache_lock:
        _room_mean_cache[room_id] = (mean, now_ts)
    return mean


def training_rows(db: Session, limit: int = 8000) -> np.ndarray:
    rows = (
        db.query(EnergyReading.room_id, EnergyReading.power_w, EnergyReading.ts)
        .filter(EnergyReading.room_id.isnot(None))
        .order_by(EnergyReading.ts.desc())
        .limit(limit)
        .all()
    )
    if not rows:
        return np.empty((0, len(ANOMALY_FEATURES)))
    means: dict[int, float] = {}
    grouped: dict[int, list[float]] = {}
    for room_id, power, _ts in rows:
        grouped.setdefault(room_id, []).append(float(power))
    for room_id, values in grouped.items():
        means[room_id] = float(np.mean(values))
    vectors = [
        anomaly_vector(float(power), ts, means.get(room_id, 0.0))
        for room_id, power, ts in rows
    ]
    return np.asarray(vectors, dtype=float)


def train_anomaly_model(db: Session, force: bool = False) -> dict[str, Any]:
    if not force:
        existing = load_anomaly_model()
        if existing is not None:
            return existing.meta
    matrix = training_rows(db)
    source = "historical_readings"
    if matrix.shape[0] < 300:
        matrix = synthetic_anomaly_matrix(1800, seed=42)
        source = "synthetic_baseline"
    contamination = float(min(max(settings.if_contamination, 0.005), 0.2))
    iso = IsolationForest(
        n_estimators=200,
        contamination=contamination,
        random_state=42,
        n_jobs=1,
    )
    iso.fit(matrix)
    train_raw = -iso.decision_function(matrix)
    sorted_scores = np.sort(train_raw)
    threshold_pct = (1.0 - contamination) * 100.0
    meta = {
        "name": MODEL_NAME,
        "version": MODEL_VERSION,
        "model_type": "IsolationForest (scikit-learn)",
        "rows": int(matrix.shape[0]),
        "training_source": source,
        "trained_at": utcnow().isoformat(),
        "contamination": contamination,
        "threshold_percentile": threshold_pct,
        "features": ANOMALY_FEATURES,
        "note": "Scores are anomaly percentiles against the training distribution, not probabilities.",
    }
    model = AnomalyModel(model=iso, sorted_train_scores=sorted_scores, threshold_percentile=threshold_pct, meta=meta)
    set_anomaly_model(model)

    try:
        for row in db.query(ModelVersion).filter(ModelVersion.name == MODEL_NAME, ModelVersion.is_active.is_(True)).all():
            row.is_active = False
        db.add(
            ModelVersion(
                name=MODEL_NAME,
                version=MODEL_VERSION,
                model_type=meta["model_type"],
                rows=meta["rows"],
                training_source=source,
                metrics_json={"contamination": contamination, "threshold_percentile": threshold_pct},
                params_json={"n_estimators": 200, "random_state": 42},
                artifact_path="data/models/isolation_forest.joblib",
                is_active=True,
            )
        )
        db.commit()
    except Exception:  # noqa: BLE001
        db.rollback()
    logger.info("Isolation Forest trained: rows=%s source=%s", meta["rows"], source)
    return meta


def score_power(db: Session, room_id: int, power_w: float, ts: datetime, night_start: int = 22, night_end: int = 6) -> dict[str, Any]:
    model = load_anomaly_model()
    if model is None:
        return {"is_anomaly": False, "score": 0.0, "available": False}
    mean_power = room_mean_power(db, room_id)
    vector = anomaly_vector(power_w, ts, mean_power, night_start=night_start, night_end=night_end)
    is_anomaly, score = model.score_one(vector)
    return {"is_anomaly": is_anomaly, "score": score, "available": True, "threshold": model.threshold_percentile}


def anomaly_model_status() -> dict[str, Any]:
    model = load_anomaly_model()
    return model.meta if model is not None else {"trained": False}
