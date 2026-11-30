"""Train the Isolation Forest / XGBoost / optional autoencoder pipeline.

Usage (from backend/):
    python scripts/train.py            # train or load cached artifacts
    python scripts/train.py --force    # retrain and overwrite artifacts
    AUTOENCODER_ENABLED=true python scripts/train.py --force
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database.db import SessionLocal, init_db  # noqa: E402
from app.ml.pipeline import train_all  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Train Global TrustNet ML models")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--accounts", type=int, default=150)
    args = parser.parse_args()

    init_db()
    with SessionLocal() as db:
        metadata = train_all(db, force=args.force, n_accounts=args.accounts)

    summary = {
        "trained_at": metadata.get("trained_at"),
        "training_seconds": metadata.get("training_seconds"),
        "loaded_from_cache": metadata.get("loaded_from_cache"),
        "isolation_forest": metadata.get("isolation_forest"),
        "xgboost": {
            key: metadata.get("xgboost", {}).get(key)
            for key in ["precision", "recall", "f1", "false_positive_rate", "roc_auc", "pr_auc"]
        },
        "autoencoder": metadata.get("autoencoder"),
        "weight_calibration": metadata.get("weight_calibration"),
    }
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
