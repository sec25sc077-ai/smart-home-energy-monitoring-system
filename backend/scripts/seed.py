"""Seed the database with reproducible synthetic accounts and transactions.

Usage (from backend/):
    python scripts/seed.py --reset --accounts 160 --seed 42
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database.db import SessionLocal, init_db  # noqa: E402
from app.ml.pipeline import get_registry  # noqa: E402
from app.services.seed import ensure_users, seed_database  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed Global TrustNet synthetic data")
    parser.add_argument("--reset", action="store_true", help="delete existing transaction data first")
    parser.add_argument("--accounts", type=int, default=160)
    parser.add_argument("--transactions-per-account", type=int, default=14)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--skip-analysis", action="store_true", help="load rows without scoring them")
    args = parser.parse_args()

    init_db()
    with SessionLocal() as db:
        ensure_users(db)
        get_registry(db)
        summary = seed_database(
            db,
            seed=args.seed,
            n_accounts=args.accounts,
            base_tx_per_account=args.transactions_per_account,
            force=args.reset,
            analyse=not args.skip_analysis,
        )
    print(json.dumps(summary, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
