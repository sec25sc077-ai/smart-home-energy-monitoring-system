from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.graph.network import account_payload, load_graph, validate_graph
from app.models import Account, Investigation, RiskAlert, Transaction, User
from app.schemas.schemas import AlertStatusUpdate
from app.security.security import audit, get_current_user, require_role
from app.services.analysis import alert_context, analyse_account

router = APIRouter(prefix="/api/risk", tags=["risk"])


@router.get("/alerts")
def list_alerts(
    status: str | None = None,
    category: str | None = Query(default=None, pattern="^(low|moderate|high|critical)$"),
    account_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    query = db.query(RiskAlert)
    if status:
        query = query.filter(RiskAlert.status == status)
    if category:
        query = query.filter(RiskAlert.category == category)
    if account_id:
        query = query.filter(RiskAlert.account_id == account_id)
    total = query.count()
    alerts = query.order_by(RiskAlert.risk_score.desc(), RiskAlert.created_at.desc()).offset(offset).limit(limit).all()
    names = {
        a.id: a.holder_name
        for a in db.query(Account).filter(Account.id.in_({a.account_id for a in alerts}))
    } if alerts else {}
    return {
        "items": [
            {
                "id": a.id,
                "account_id": a.account_id,
                "holder_name": names.get(a.account_id),
                "transaction_id": a.transaction_id,
                "risk_score": a.risk_score,
                "category": a.category,
                "status": a.status,
                "title": a.title,
                "summary": a.summary,
                "reasons": a.reasons,
                "factors": a.factors,
                "created_at": a.created_at.isoformat(),
                "updated_at": a.updated_at.isoformat(),
            }
            for a in alerts
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.get("/alerts/{alert_id}")
def alert_detail(
    alert_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    alert = db.get(RiskAlert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    context = alert_context(db, alert)
    graph = validate_graph(load_graph(db))
    network = account_payload(graph, alert.account_id, depth=2)
    investigations = (
        db.query(Investigation)
        .filter(Investigation.alert_id == alert_id)
        .order_by(Investigation.created_at.desc())
        .all()
    )
    return {
        "alert": {
            "id": alert.id,
            "account_id": alert.account_id,
            "transaction_id": alert.transaction_id,
            "risk_score": alert.risk_score,
            "category": alert.category,
            "status": alert.status,
            "title": alert.title,
            "summary": alert.summary,
            "reasons": alert.reasons,
            "factors": alert.factors,
            "transaction_ids": alert.transaction_ids,
            "model_version": alert.model_version,
            "created_at": alert.created_at.isoformat(),
        },
        "account": context["account"],
        "transactions": context["transactions"],
        "network": context["network"],
        "network_graph": network,
        "investigations": [
            {
                "id": i.id,
                "investigator": i.investigator,
                "status": i.status,
                "notes": i.notes,
                "created_at": i.created_at.isoformat(),
            }
            for i in investigations
        ],
        "disclaimer": context["disclaimer"],
    }


@router.patch("/alerts/{alert_id}")
def update_alert(
    alert_id: str,
    payload: AlertStatusUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_role("senior_analyst")),
):
    alert = db.get(RiskAlert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    previous = alert.status
    alert.status = payload.status
    db.commit()
    audit(
        db,
        user.email,
        "update_alert_status",
        "alert",
        alert_id,
        f"{previous} -> {payload.status}",
    )
    return {"id": alert.id, "status": alert.status, "updated_at": alert.updated_at.isoformat()}


@router.post("/alerts/{alert_id}/investigations", status_code=201)
def create_investigation(
    alert_id: str,
    notes: str = Query(default="", max_length=2000),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    alert = db.get(RiskAlert, alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    investigation = Investigation(
        alert_id=alert_id,
        investigator=user.email,
        status="open",
        notes=notes,
        summary=alert.summary,
    )
    db.add(investigation)
    db.commit()
    audit(db, user.email, "open_investigation", "alert", alert_id)
    return {
        "id": investigation.id,
        "alert_id": alert_id,
        "investigator": investigation.investigator,
        "status": investigation.status,
        "notes": investigation.notes,
        "created_at": investigation.created_at.isoformat(),
    }


@router.get("/score/{account_id}")
def account_risk_score(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if db.get(Account, account_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    assessment = analyse_account(db, account_id, persist=False)
    latest_tx = (
        db.query(Transaction)
        .filter(Transaction.sender_id == account_id)
        .order_by(Transaction.timestamp.desc())
        .first()
    )
    return {
        "account_id": account_id,
        **assessment,
        "latest_transaction": latest_tx.id if latest_tx else None,
        "transactions_scored": db.query(func.count(Transaction.id))
        .filter(Transaction.sender_id == account_id)
        .scalar(),
    }


@router.get("/stats")
def risk_stats(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = (
        db.query(RiskAlert.category, func.count(RiskAlert.id))
        .group_by(RiskAlert.category)
        .all()
    )
    status_rows = (
        db.query(RiskAlert.status, func.count(RiskAlert.id)).group_by(RiskAlert.status).all()
    )
    return {
        "by_category": {category: count for category, count in rows},
        "by_status": {status: count for status, count in status_rows},
    }
