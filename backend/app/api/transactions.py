from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models import Account, RiskAssessment, Transaction, User
from app.schemas.schemas import TransactionCreate
from app.security.security import audit, get_current_user, require_role, transaction_hash
from app.services.analysis import analyse_transaction

router = APIRouter(prefix="/api/transactions", tags=["transactions"])


def serialise(t: Transaction, sender_name: str | None = None, receiver_name: str | None = None) -> dict:
    return {
        "id": t.id,
        "sender_id": t.sender_id,
        "sender_name": sender_name,
        "receiver_id": t.receiver_id,
        "receiver_name": receiver_name,
        "amount": t.amount,
        "currency": t.currency,
        "sender_country": t.sender_country,
        "receiver_country": t.receiver_country,
        "country": t.receiver_country,
        "timestamp": t.timestamp.isoformat(),
        "tx_type": t.tx_type,
        "channel": t.channel,
        "status": t.status,
        "is_cross_border": t.is_cross_border,
        "scenario": t.scenario,
        "risk_score": t.risk_score,
        "risk_category": t.risk_category,
        "integrity_hash": t.integrity_hash,
    }


@router.get("")
def list_transactions(
    q: str | None = None,
    country: str | None = None,
    sender_id: str | None = None,
    receiver_id: str | None = None,
    account_id: str | None = None,
    min_amount: float | None = Query(default=None, ge=0),
    max_amount: float | None = Query(default=None, ge=0),
    start: datetime | None = None,
    end: datetime | None = None,
    risk_category: str | None = Query(default=None, pattern="^(low|moderate|high|critical)$"),
    tx_type: str | None = None,
    scenario: str | None = None,
    sort: str = Query(default="timestamp", pattern="^(timestamp|amount|risk_score)$"),
    order: str = Query(default="desc", pattern="^(asc|desc)$"),
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = db.query(Transaction)
    if q:
        term = f"%{q.strip()}%"
        query = query.filter(
            or_(
                Transaction.id.ilike(term),
                Transaction.sender_id.ilike(term),
                Transaction.receiver_id.ilike(term),
            )
        )
    if country:
        query = query.filter(
            or_(Transaction.receiver_country == country, Transaction.sender_country == country)
        )
    if sender_id:
        query = query.filter(Transaction.sender_id == sender_id)
    if receiver_id:
        query = query.filter(Transaction.receiver_id == receiver_id)
    if account_id:
        query = query.filter(
            or_(Transaction.sender_id == account_id, Transaction.receiver_id == account_id)
        )
    if min_amount is not None:
        query = query.filter(Transaction.amount >= min_amount)
    if max_amount is not None:
        query = query.filter(Transaction.amount <= max_amount)
    if start is not None:
        query = query.filter(Transaction.timestamp >= start.replace(tzinfo=None) if start.tzinfo else Transaction.timestamp >= start)
    if end is not None:
        query = query.filter(Transaction.timestamp <= end.replace(tzinfo=None) if end.tzinfo else Transaction.timestamp <= end)
    if risk_category:
        query = query.filter(Transaction.risk_category == risk_category)
    if tx_type:
        query = query.filter(Transaction.tx_type == tx_type)
    if scenario:
        query = query.filter(Transaction.scenario == scenario)

    total = query.count()
    column = {
        "timestamp": Transaction.timestamp,
        "amount": Transaction.amount,
        "risk_score": Transaction.risk_score,
    }[sort]
    ordering = column.desc() if order == "desc" else column.asc()
    rows = query.order_by(ordering).offset(offset).limit(limit).all()

    names = {
        a.id: a.holder_name
        for a in db.query(Account).filter(
            Account.id.in_({t.sender_id for t in rows} | {t.receiver_id for t in rows})
        )
    } if rows else {}
    return {
        "items": [serialise(t, names.get(t.sender_id), names.get(t.receiver_id)) for t in rows],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.post("", status_code=201)
def create_transaction(
    payload: TransactionCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_role("analyst")),
):
    sender = db.get(Account, payload.sender_id)
    receiver = db.get(Account, payload.receiver_id)
    if sender is None or receiver is None:
        raise HTTPException(status_code=404, detail="Sender or receiver account not found")
    if sender.id == receiver.id:
        raise HTTPException(status_code=422, detail="Sender and receiver must differ")

    timestamp = payload.timestamp or datetime.now(timezone.utc).replace(tzinfo=None)
    if timestamp.tzinfo is not None:
        timestamp = timestamp.astimezone(timezone.utc).replace(tzinfo=None)
    transaction = Transaction(
        id=f"TXM{int(datetime.now().timestamp() * 1000)}",
        sender_id=sender.id,
        receiver_id=receiver.id,
        amount=round(payload.amount, 2),
        currency=payload.currency,
        sender_country=sender.country,
        receiver_country=receiver.country,
        timestamp=timestamp,
        tx_type=payload.tx_type,
        channel=payload.channel,
        status="completed",
        is_cross_border=sender.country != receiver.country,
        scenario="A",
        notes=payload.notes,
        integrity_hash=transaction_hash(
            {
                "sender_id": sender.id,
                "receiver_id": receiver.id,
                "amount": round(payload.amount, 2),
                "currency": payload.currency,
                "timestamp": timestamp.isoformat(),
            }
        ),
    )
    db.add(transaction)
    db.commit()
    db.refresh(transaction)

    assessment = analyse_transaction(db, transaction)
    audit(db, user.email, "create_transaction", "transaction", transaction.id, f"{payload.amount} {payload.currency}")
    return {
        "transaction": serialise(transaction, sender.holder_name, receiver.holder_name),
        "assessment": assessment,
    }


@router.get("/{transaction_id}")
def get_transaction(
    transaction_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    transaction = db.get(Transaction, transaction_id)
    if transaction is None:
        raise HTTPException(status_code=404, detail="Transaction not found")
    sender = db.get(Account, transaction.sender_id)
    receiver = db.get(Account, transaction.receiver_id)
    assessment = (
        db.query(RiskAssessment)
        .filter(RiskAssessment.transaction_id == transaction_id)
        .order_by(RiskAssessment.created_at.desc())
        .first()
    )
    return {
        "transaction": serialise(
            transaction,
            sender.holder_name if sender else None,
            receiver.holder_name if receiver else None,
        ),
        "assessment": (
            {
                "overall": assessment.overall,
                "category": assessment.category,
                "behaviour_score": assessment.behaviour_score,
                "graph_score": assessment.graph_score,
                "temporal_score": assessment.temporal_score,
                "identity_score": assessment.identity_score,
                "weights": assessment.weights,
                "reasons": (assessment.detail or {}).get("reasons", []),
                "model_outputs": (assessment.detail or {}).get("model_outputs", {}),
                "created_at": assessment.created_at.isoformat(),
            }
            if assessment
            else None
        ),
    }
