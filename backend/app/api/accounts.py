from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models import Account, FinancialProfile, Recipient, RiskAlert, Transaction, User
from app.security.security import get_current_user
from app.services.analysis import analyse_account, update_profile

router = APIRouter(prefix="/api/accounts", tags=["accounts"])


def _risk_map(db: Session, account_ids: list[str]) -> dict[str, dict]:
    if not account_ids:
        return {}
    rows = (
        db.query(Transaction.sender_id, func.max(Transaction.risk_score))
        .filter(Transaction.sender_id.in_(account_ids))
        .group_by(Transaction.sender_id)
        .all()
    )
    alerts = (
        db.query(RiskAlert.account_id, RiskAlert.id, RiskAlert.category)
        .filter(RiskAlert.account_id.in_(account_ids))
        .order_by(RiskAlert.created_at.desc())
        .all()
    )
    alert_map: dict[str, dict] = {}
    for account_id, alert_id, category in alerts:
        alert_map.setdefault(account_id, {"alert_id": alert_id, "category": category})
    return {
        account_id: {
            "max_risk_score": round(float(score or 0), 2),
            "latest_alert_id": alert_map.get(account_id, {}).get("alert_id"),
            "alert_category": alert_map.get(account_id, {}).get("category"),
        }
        for account_id, score in rows
    }


@router.get("")
def list_accounts(
    q: str | None = None,
    country: str | None = None,
    kyc_status: str | None = None,
    risk: str | None = Query(default=None, pattern="^(low|moderate|high|critical)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = db.query(Account)
    if q:
        term = f"%{q.strip()}%"
        query = query.filter(or_(Account.id.ilike(term), Account.holder_name.ilike(term), Account.country.ilike(term)))
    if country:
        query = query.filter(Account.country == country)
    if kyc_status:
        query = query.filter(Account.kyc_status == kyc_status)
    if risk:
        risky_ids = [
            row[0]
            for row in db.query(Transaction.sender_id)
            .filter(Transaction.risk_category == risk)
            .distinct()
            .all()
        ]
        if not risky_ids:
            return {"items": [], "total": 0, "limit": limit, "offset": offset}
        query = query.filter(Account.id.in_(risky_ids))

    total = query.count()
    accounts = query.order_by(Account.id).offset(offset).limit(limit).all()
    risks = _risk_map(db, [a.id for a in accounts])
    return {
        "items": [
            {
                "id": a.id,
                "holder_name": a.holder_name,
                "account_type": a.account_type,
                "country": a.country,
                "city": a.city,
                "currency": a.currency,
                "kyc_status": a.kyc_status,
                "verified_income": a.verified_income,
                "available_funds": a.available_funds,
                "savings": a.savings,
                "source_of_funds": a.source_of_funds,
                "status": a.status,
                "risk": risks.get(a.id, {"max_risk_score": 0.0, "latest_alert_id": None}),
            }
            for a in accounts
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.get("/{account_id}")
def account_detail(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    account = db.get(Account, account_id)
    if account is None:
        raise HTTPException(status_code=404, detail=f"Account {account_id} not found")
    profile = db.get(FinancialProfile, account_id)
    stats = (
        db.query(
            func.count(Transaction.id),
            func.coalesce(func.sum(Transaction.amount), 0.0),
            func.coalesce(func.max(Transaction.risk_score), 0.0),
        )
        .filter(Transaction.sender_id == account_id)
        .one()
    )
    inflow = (
        db.query(func.coalesce(func.sum(Transaction.amount), 0.0))
        .filter(Transaction.receiver_id == account_id)
        .scalar()
        or 0.0
    )
    countries = [
        row[0]
        for row in db.query(Transaction.receiver_country)
        .filter(Transaction.sender_id == account_id)
        .distinct()
        .all()
    ]
    alert = (
        db.query(RiskAlert)
        .filter(RiskAlert.account_id == account_id)
        .order_by(RiskAlert.created_at.desc())
        .first()
    )
    assessment = analyse_account(db, account_id, persist=False)
    return {
        "account": {
            "id": account.id,
            "holder_name": account.holder_name,
            "account_type": account.account_type,
            "country": account.country,
            "city": account.city,
            "currency": account.currency,
            "opened_at": account.opened_at.isoformat(),
            "kyc_status": account.kyc_status,
            "verified_income": account.verified_income,
            "available_funds": account.available_funds,
            "savings": account.savings,
            "source_of_funds": account.source_of_funds,
            "status": account.status,
        },
        "profile": {
            "avg_amount": profile.avg_amount if profile else 0.0,
            "median_amount": profile.median_amount if profile else 0.0,
            "max_usual_amount": profile.max_usual_amount if profile else 0.0,
            "txn_count": profile.txn_count if profile else 0,
            "weekly_count": profile.weekly_count if profile else 0,
            "monthly_count": profile.monthly_count if profile else 0,
            "recipient_diversity": profile.recipient_diversity if profile else 0.0,
            "ewma_amount": profile.ewm_amount if profile else 0.0,
        },
        "stats": {
            "outflow": round(float(stats[1]), 2),
            "inflow": round(float(inflow), 2),
            "transaction_count": int(stats[0]),
            "max_risk_score": round(float(stats[2] or 0), 2),
            "countries": countries,
        },
        "risk": assessment,
        "latest_alert": (
            {
                "id": alert.id,
                "risk_score": alert.risk_score,
                "category": alert.category,
                "title": alert.title,
                "status": alert.status,
            }
            if alert
            else None
        ),
        "disclaimer": "Simulated KYC and financial data. Alerts are not findings of guilt.",
    }


@router.get("/{account_id}/profile")
def account_profile(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    account = db.get(Account, account_id)
    if account is None:
        raise HTTPException(status_code=404, detail=f"Account {account_id} not found")
    profile = update_profile(db, account_id)
    recipients = (
        db.query(Recipient)
        .filter(Recipient.account_id == account_id)
        .order_by(Recipient.txn_count.desc())
        .limit(10)
        .all()
    )
    assessment = analyse_account(db, account_id, persist=False)
    history = (
        db.query(Transaction)
        .filter(Transaction.sender_id == account_id)
        .order_by(Transaction.timestamp.asc())
        .limit(500)
        .all()
    )
    return {
        "account_id": account_id,
        "verified_income": account.verified_income,
        "available_funds": account.available_funds,
        "savings": account.savings,
        "source_of_funds": account.source_of_funds,
        "kyc_status": account.kyc_status,
        "profile": {
            "avg_amount": profile.avg_amount if profile else 0.0,
            "median_amount": profile.median_amount if profile else 0.0,
            "mad_amount": profile.mad_amount if profile else 0.0,
            "std_amount": profile.std_amount if profile else 0.0,
            "max_usual_amount": profile.max_usual_amount if profile else 0.0,
            "ewma_amount": profile.ewm_amount if profile else 0.0,
            "daily_count": profile.daily_count if profile else 0,
            "weekly_count": profile.weekly_count if profile else 0,
            "monthly_count": profile.monthly_count if profile else 0,
            "txn_count": profile.txn_count if profile else 0,
            "unique_recipients": profile.unique_recipients if profile else 0,
            "recipient_diversity": profile.recipient_diversity if profile else 0.0,
            "last_activity_at": profile.last_activity_at.isoformat() if profile and profile.last_activity_at else None,
        },
        "recipients": [
            {
                "recipient_id": r.recipient_id,
                "txn_count": r.txn_count,
                "total_amount": r.total_amount,
                "first_seen": r.first_seen.isoformat(),
                "last_seen": r.last_seen.isoformat(),
            }
            for r in recipients
        ],
        "risk": assessment,
        "history": [
            {
                "id": t.id,
                "amount": t.amount,
                "timestamp": t.timestamp.isoformat(),
                "receiver_id": t.receiver_id,
                "receiver_country": t.receiver_country,
                "risk_score": t.risk_score,
                "risk_category": t.risk_category,
                "is_cross_border": t.is_cross_border,
            }
            for t in history
        ],
        "disclaimer": "Personal baseline statistics are computed from simulated history.",
    }


@router.get("/{account_id}/transactions")
def account_transactions(
    account_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if db.get(Account, account_id) is None:
        raise HTTPException(status_code=404, detail=f"Account {account_id} not found")
    query = db.query(Transaction).filter(
        (Transaction.sender_id == account_id) | (Transaction.receiver_id == account_id)
    )
    total = query.count()
    rows = query.order_by(Transaction.timestamp.desc()).offset(offset).limit(limit).all()
    return {
        "items": [_tx(t) for t in rows],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def _tx(t: Transaction) -> dict[str, Any]:
    return {
        "id": t.id,
        "sender_id": t.sender_id,
        "receiver_id": t.receiver_id,
        "amount": t.amount,
        "currency": t.currency,
        "sender_country": t.sender_country,
        "receiver_country": t.receiver_country,
        "timestamp": t.timestamp.isoformat(),
        "tx_type": t.tx_type,
        "status": t.status,
        "is_cross_border": t.is_cross_border,
        "scenario": t.scenario,
        "risk_score": t.risk_score,
        "risk_category": t.risk_category,
        "integrity_hash": t.integrity_hash,
    }
