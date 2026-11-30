from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.database.db import SessionLocal, get_db
from app.ml.pipeline import get_registry, train_all
from app.models import ModelVersion, User
from app.security.security import audit, require_role
from app.services.realtime import manager

router = APIRouter(prefix="/api/models", tags=["models"])


@router.get("/performance")
def performance(db: Session = Depends(get_db), user: User = Depends(require_role("analyst"))):
    registry = get_registry(db)
    versions = db.query(ModelVersion).order_by(ModelVersion.trained_at.desc()).all()
    return {
        "metadata": registry.metadata,
        "registry": registry.status(),
        "versions": [
            {
                "id": v.id,
                "name": v.name,
                "version": v.version,
                "algorithm": v.algorithm,
                "trained_at": v.trained_at.isoformat(),
                "dataset_size": v.dataset_size,
                "metrics": v.metrics,
                "feature_importance": v.feature_importance,
                "notes": v.notes,
            }
            for v in versions
        ],
        "disclosure": registry.metadata.get("disclosure"),
        "disclaimer": "All metrics are computed on simulated data and are not production performance claims.",
    }


@router.get("/status")
def status(db: Session = Depends(get_db), user: User = Depends(require_role("analyst"))):
    registry = get_registry(db)
    return {
        "registry": registry.status(),
        "dataset": registry.metadata.get("dataset", {}),
        "trained_at": registry.metadata.get("trained_at"),
        "model_version": registry.metadata.get("model_version"),
        "weight_calibration": registry.metadata.get("weight_calibration", {}),
    }


@router.post("/train")
async def retrain(user: User = Depends(require_role("admin"))):
    def _job() -> dict:
        with SessionLocal() as db:
            return train_all(db, force=True)

    metadata = await asyncio.to_thread(_job)
    get_registry(force=True)
    with SessionLocal() as db:
        audit(db, user.email, "retrain_models", "model", detail=metadata.get("model_version", ""))
    await manager.broadcast("models_retrained", {"trained_at": metadata.get("trained_at")})
    return {
        "trained_at": metadata.get("trained_at"),
        "training_seconds": metadata.get("training_seconds"),
        "dataset": metadata.get("dataset"),
        "xgboost": {
            key: metadata.get("xgboost", {}).get(key)
            for key in ["precision", "recall", "f1", "roc_auc", "false_positive_rate"]
        },
    }
