"""Deterministic seeding of users, accounts, transactions, profiles and alerts."""
from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone

import numpy as np
from sqlalchemy import delete, func
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    Account,
    AuditLog,
    FinancialProfile,
    Investigation,
    Recipient,
    RiskAlert,
    RiskAssessment,
    Transaction,
    User,
)
from app.security.security import hash_password, transaction_hash
from app.services.synthetic import SUSPICIOUS_SCENARIOS, generate_dataset

logger = logging.getLogger("trustnet.seed")


def ensure_users(db: Session) -> int:
    """Create the first account from BOOTSTRAP_EMAIL / BOOTSTRAP_PASSWORD.

    Nothing is created once any user exists, so a real database is never
    repopulated with seeded credentials on restart.
    """
    if db.query(User).count() > 0:
        return 0
    email = settings.bootstrap_email
    if not email:
        logger.warning(
            "No users and no BOOTSTRAP_EMAIL set; sign-in is unavailable until one is configured."
        )
        return 0

    password = settings.bootstrap_password
    generated = not password
    if generated:
        password = secrets.token_urlsafe(18)

    db.add(
        User(
            email=email,
            name=settings.bootstrap_name,
            role=settings.bootstrap_role,
            password_hash=hash_password(password),
            # Provisioned out of band by whoever deploys the instance.
            email_verified_at=datetime.now(timezone.utc).replace(tzinfo=None),
        )
    )
    db.commit()
    logger.info("Created bootstrap %s account %s", settings.bootstrap_role, email)
    if generated:
        logger.warning(
            "BOOTSTRAP_PASSWORD was unset; generated one-time password for %s: %s "
            "(set BOOTSTRAP_PASSWORD to choose your own)",
            email,
            password,
        )
    return 1


def reset_transaction_data(db: Session) -> None:
    db.execute(delete(Investigation))
    db.execute(delete(RiskAssessment))
    db.execute(delete(RiskAlert))
    db.execute(delete(Recipient))
    db.execute(delete(Transaction))
    db.execute(delete(FinancialProfile))
    db.execute(delete(Account))
    db.commit()


def _build_profiles(accounts, transactions) -> list[FinancialProfile]:
    by_sender: dict[str, list] = {}
    for tx in transactions:
        by_sender.setdefault(tx["sender_id"], []).append(tx)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    profiles = []
    for account in accounts:
        rows = by_sender.get(account.id, [])
        if not rows:
            profiles.append(FinancialProfile(account_id=account.id, txn_count=0))
            continue
        amounts = np.array([r["amount"] for r in rows], dtype=float)
        median = float(np.median(amounts))
        mad = float(np.median(np.abs(amounts - median)))
        weekly = sum(1 for r in rows if r["timestamp"] >= now - timedelta(days=7))
        monthly = sum(1 for r in rows if r["timestamp"] >= now - timedelta(days=30))
        daily = sum(1 for r in rows if r["timestamp"] >= now - timedelta(days=1))
        unique = len({r["receiver_id"] for r in rows})
        profiles.append(
            FinancialProfile(
                account_id=account.id,
                avg_amount=round(float(amounts.mean()), 2),
                median_amount=round(median, 2),
                mad_amount=round(mad, 2),
                std_amount=round(float(amounts.std(ddof=1)) if len(amounts) > 1 else 0.0, 2),
                max_usual_amount=round(
                    float(amounts.mean() + 3 * (amounts.std(ddof=1) if len(amounts) > 1 else 0)), 2
                ),
                ewm_amount=round(float(_ewma(amounts)), 2),
                txn_count=len(rows),
                daily_count=daily,
                weekly_count=weekly,
                monthly_count=monthly,
                unique_recipients=unique,
                recipient_diversity=round(unique / max(len(rows), 1), 4),
                last_activity_at=max(r["timestamp"] for r in rows),
                updated_at=now,
            )
        )
    return profiles


def _ewma(amounts: np.ndarray, alpha: float = 0.25) -> float:
    value = float(amounts[0])
    for amount in amounts[1:]:
        value = alpha * float(amount) + (1 - alpha) * value
    return value


def seed_database(
    db: Session,
    *,
    seed: int = 42,
    n_accounts: int = 160,
    base_tx_per_account: int = 14,
    history_days: int = 45,
    force: bool = False,
    analyse: bool = True,
) -> dict:
    """Create the synthetic corpus. No-op when data exists unless ``force``."""
    ensure_users(db)
    existing = db.query(func.count(Account.id)).scalar() or 0
    if existing and not force:
        return {"seeded": False, "accounts": existing, "reason": "data already present"}

    if force:
        reset_transaction_data(db)

    dataset = generate_dataset(
        seed=seed,
        n_accounts=n_accounts,
        base_tx_per_account=base_tx_per_account,
        history_days=history_days,
    )
    logger.info(
        "Generated %d accounts and %d transactions %s",
        len(dataset.accounts),
        len(dataset.transactions),
        dataset.scenario_counts,
    )

    db.add_all(
        [
            Account(
                id=a.id,
                holder_name=a.holder_name,
                account_type=a.account_type,
                country=a.country,
                city=a.city,
                currency=a.currency,
                opened_at=a.opened_at,
                kyc_status=a.kyc_status,
                verified_income=a.verified_income,
                available_funds=a.available_funds,
                savings=a.savings,
                source_of_funds=a.source_of_funds,
                status=a.status,
            )
            for a in dataset.accounts
        ]
    )
    db.flush()

    tx_rows = []
    for tx in dataset.transactions:
        payload = {
            "sender_id": tx.sender_id,
            "receiver_id": tx.receiver_id,
            "amount": tx.amount,
            "currency": tx.currency,
            "timestamp": tx.timestamp,
        }
        tx_rows.append(
            Transaction(
                id=tx.id,
                sender_id=tx.sender_id,
                receiver_id=tx.receiver_id,
                amount=tx.amount,
                currency=tx.currency,
                sender_country=tx.sender_country,
                receiver_country=tx.receiver_country,
                timestamp=tx.timestamp,
                tx_type=tx.tx_type,
                channel=tx.channel,
                status="completed",
                is_cross_border=tx.sender_country != tx.receiver_country,
                scenario=tx.scenario,
                integrity_hash=transaction_hash(payload),
                notes=tx.notes,
            )
        )
    for start in range(0, len(tx_rows), 1000):
        db.add_all(tx_rows[start : start + 1000])
        db.flush()
    logger.info("Inserted %d transactions", len(tx_rows))

    # Recipient relationships.
    relationships: dict[tuple[str, str], dict] = {}
    for tx in dataset.transactions:
        key = (tx.sender_id, tx.receiver_id)
        entry = relationships.setdefault(
            key,
            {"first": tx.timestamp, "last": tx.timestamp, "count": 0, "total": 0.0},
        )
        entry["first"] = min(entry["first"], tx.timestamp)
        entry["last"] = max(entry["last"], tx.timestamp)
        entry["count"] += 1
        entry["total"] += tx.amount
    db.add_all(
        [
            Recipient(
                account_id=sender,
                recipient_id=receiver,
                first_seen=entry["first"],
                last_seen=entry["last"],
                txn_count=entry["count"],
                total_amount=round(entry["total"], 2),
            )
            for (sender, receiver), entry in relationships.items()
        ]
    )

    transaction_dicts = [
        {"sender_id": t.sender_id, "receiver_id": t.receiver_id, "amount": t.amount, "timestamp": t.timestamp}
        for t in dataset.transactions
    ]
    db.add_all(_build_profiles(dataset.accounts, transaction_dicts))
    db.add(
        AuditLog(
            actor="system",
            action="seed_dataset",
            entity="database",
            entity_id=str(seed),
            detail=(
                f"{len(dataset.accounts)} accounts, {len(dataset.transactions)} transactions, "
                f"scenarios {dataset.scenario_counts}"
            ),
        )
    )
    db.commit()

    summary = {
        "seeded": True,
        "accounts": len(dataset.accounts),
        "transactions": len(dataset.transactions),
        "scenario_counts": dataset.scenario_counts,
        "suspicious_scenarios": sorted(SUSPICIOUS_SCENARIOS),
    }

    if analyse:
        from app.services.analysis import batch_analyse

        analysis = batch_analyse(db)
        summary["analysis"] = analysis
        logger.info("Initial analysis: %s", analysis)
    return summary


def dataset_overview(db: Session) -> dict:
    return {
        "accounts": db.query(func.count(Account.id)).scalar() or 0,
        "transactions": db.query(func.count(Transaction.id)).scalar() or 0,
        "alerts": db.query(func.count(RiskAlert.id)).scalar() or 0,
    }
