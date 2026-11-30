from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.graph.network import analyze_network, validate_graph, load_graph
from app.models import Account, Transaction, User
from app.schemas.schemas import TransactionAnalyzeRequest
from app.security.security import audit, get_current_user
from app.services.analysis import analyse_account, analyse_transaction, batch_analyse

router = APIRouter(prefix="/api/analyze", tags=["analysis"])


@router.post("/transaction")
def analyze_transaction_endpoint(
    payload: TransactionAnalyzeRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if payload.transaction_id:
        transaction = db.get(Transaction, payload.transaction_id)
        if transaction is None:
            raise HTTPException(status_code=404, detail="Transaction not found")
        assessment = analyse_transaction(db, transaction)
        audit(db, user.email, "analyze_transaction", "transaction", transaction.id)
        return {"transaction_id": transaction.id, "assessment": assessment}

    if not (payload.sender_id and payload.receiver_id and payload.amount):
        raise HTTPException(
            status_code=422,
            detail="Provide transaction_id, or sender_id + receiver_id + amount for a what-if analysis",
        )
    sender = db.get(Account, payload.sender_id)
    receiver = db.get(Account, payload.receiver_id)
    if sender is None or receiver is None:
        raise HTTPException(status_code=404, detail="Sender or receiver account not found")
    if sender.id == receiver.id:
        raise HTTPException(status_code=422, detail="Sender and receiver must differ")

    # What-if analysis: scored through the identical pipeline without persisting.
    simulated = Transaction(
        id=f"WHATIF-{datetime.now().strftime('%H%M%S')}",
        sender_id=sender.id,
        receiver_id=receiver.id,
        amount=float(payload.amount),
        currency=payload.currency,
        sender_country=sender.country,
        receiver_country=receiver.country,
        timestamp=datetime.now(timezone.utc).replace(tzinfo=None),
        tx_type=payload.tx_type,
        channel="what-if",
        status="simulated",
        is_cross_border=sender.country != receiver.country,
        scenario="A",
    )
    assessment = analyse_transaction(db, simulated, persist=False)
    return {
        "transaction_id": None,
        "what_if": True,
        "sender_id": sender.id,
        "receiver_id": receiver.id,
        "amount": simulated.amount,
        "assessment": assessment,
    }


@router.post("/account/{account_id}")
def analyze_account_endpoint(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    try:
        assessment = analyse_account(db, account_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    audit(db, user.email, "analyze_account", "account", account_id)
    return assessment


@router.post("/network")
def analyze_network_endpoint(
    refresh: bool = True,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    graph = validate_graph(load_graph(db))
    analysis = analyze_network(graph)
    result = {"graph": analysis, "rescored": None}
    if refresh:
        result["rescored"] = batch_analyse(db)
    audit(db, user.email, "analyze_network", "graph", detail=f"refresh={refresh}")
    return result
