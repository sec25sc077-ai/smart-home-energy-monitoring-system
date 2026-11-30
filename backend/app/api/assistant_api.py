from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.models import User
from app.schemas.schemas import AssistantResponse, ExplainRequest, InvestigateRequest
from app.security.security import audit, get_current_user
from app.services.assistant import explain, investigate

router = APIRouter(prefix="/api/assistant", tags=["assistant"])


@router.post("/explain", response_model=AssistantResponse)
def explain_endpoint(
    payload: ExplainRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not any([payload.account_id, payload.alert_id, payload.transaction_id]):
        raise HTTPException(
            status_code=422, detail="Provide alert_id, account_id or transaction_id"
        )
    try:
        result = explain(
            db,
            alert_id=payload.alert_id,
            account_id=payload.account_id,
            transaction_id=payload.transaction_id,
            question=payload.question,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    audit(
        db,
        user.email,
        "assistant_explain",
        "assistant",
        payload.alert_id or payload.account_id or payload.transaction_id or "",
        f"source={result['source']}",
    )
    return result


@router.post("/investigate", response_model=AssistantResponse)
def investigate_endpoint(
    payload: InvestigateRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not payload.alert_id and not payload.account_id:
        raise HTTPException(status_code=422, detail="Provide alert_id or account_id")
    try:
        result = investigate(
            db,
            alert_id=payload.alert_id,
            account_id=payload.account_id,
            question=payload.question,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    audit(
        db,
        user.email,
        "assistant_investigate",
        "assistant",
        payload.alert_id or payload.account_id or "",
        f"source={result['source']}",
    )
    return result
