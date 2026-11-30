from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database.db import get_db
from app.graph.network import (
    DISCLAIMER,
    account_payload,
    all_cycles,
    degree_centrality,
    graph_payload,
    load_graph,
    validate_graph,
)
from app.models import Account, User
from app.security.security import get_current_user

router = APIRouter(prefix="/api/graph", tags=["graph"])


@router.get("/network")
def network(
    days: int = Query(default=90, ge=1, le=400),
    min_risk: float = Query(default=0.0, ge=0, le=100),
    limit: int = Query(default=700, ge=50, le=2000),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=days)
    graph = validate_graph(load_graph(db, since=since), max_edges=limit)
    if min_risk > 0:
        graph = graph.edge_subgraph(
            [
                (u, v, k)
                for u, v, k, data in graph.edges(keys=True, data=True)
                if (data.get("risk_score") or 0) >= min_risk
            ]
        ).copy()
    payload = graph_payload(graph)
    payload["cycles"] = all_cycles(graph, max_length=4, limit=20)
    payload["top_centrality"] = [
        {"account_id": node, "centrality": value}
        for node, value in list(degree_centrality(graph).items())[:8]
    ]
    payload["disclaimer"] = DISCLAIMER
    return payload


@router.get("/account/{account_id}")
def account_network(
    account_id: str,
    depth: int = Query(default=2, ge=1, le=4),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if db.get(Account, account_id) is None:
        raise HTTPException(status_code=404, detail="Account not found")
    graph = validate_graph(load_graph(db), max_edges=1500)
    return account_payload(graph, account_id, depth=depth)
