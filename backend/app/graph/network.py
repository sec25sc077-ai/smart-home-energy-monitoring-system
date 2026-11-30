"""Model 3 — graph-based transaction network analysis with NetworkX.

Edges represent transactions. A path in this graph is an *investigative
estimate* of fund-flow relationships, never proof that the same money
physically travelled along that path.
"""
from __future__ import annotations

from collections import deque
from datetime import datetime, timedelta
from typing import Any

import networkx as nx
from sqlalchemy.orm import Session

from app.models import Account, Transaction

DISCLAIMER = (
    "Graph paths are investigative estimates of fund-flow relationships between "
    "accounts. They do not prove physical movement of the same funds."
)


def load_graph(
    db: Session,
    *,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int | None = None,
) -> nx.MultiDiGraph:
    graph = nx.MultiDiGraph()
    query = db.query(Account)
    for account in query.all():
        graph.add_node(
            account.id,
            label=account.holder_name,
            country=account.country,
            account_type=account.account_type,
            kyc_status=account.kyc_status,
            verified_income=account.verified_income,
        )
    tx_query = db.query(Transaction)
    if since is not None:
        tx_query = tx_query.filter(Transaction.timestamp >= since)
    if until is not None:
        tx_query = tx_query.filter(Transaction.timestamp <= until)
    tx_query = tx_query.order_by(Transaction.timestamp.asc())
    if limit:
        tx_query = tx_query.limit(limit)
    for tx in tx_query.all():
        if tx.sender_id not in graph:
            graph.add_node(tx.sender_id, label=tx.sender_id, country=tx.sender_country)
        if tx.receiver_id not in graph:
            graph.add_node(tx.receiver_id, label=tx.receiver_id, country=tx.receiver_country)
        graph.add_edge(
            tx.sender_id,
            tx.receiver_id,
            key=tx.id,
            id=tx.id,
            amount=tx.amount,
            currency=tx.currency,
            timestamp=tx.timestamp,
            tx_type=tx.tx_type,
            country=tx.receiver_country,
            is_cross_border=tx.is_cross_border,
            risk_score=tx.risk_score or 0.0,
            scenario=tx.scenario,
        )
    return graph


def validate_graph(graph: nx.MultiDiGraph, max_edges: int = 900) -> nx.MultiDiGraph:
    """Cap edge count for responsive visualisation (keeps highest risk + latest)."""
    if graph.number_of_edges() <= max_edges:
        return graph
    edges = sorted(
        graph.edges(keys=True, data=True),
        key=lambda item: (item[3].get("risk_score", 0.0), item[3].get("timestamp") or datetime.min),
        reverse=True,
    )[:max_edges]
    trimmed = nx.MultiDiGraph()
    for node, data in graph.nodes(data=True):
        trimmed.add_node(node, **data)
    for u, v, key, data in edges:
        trimmed.add_edge(u, v, key=key, **data)
    return trimmed


# --------------------------------------------------------------------------- #
# Core algorithms
# --------------------------------------------------------------------------- #
def bfs_connected(graph: nx.MultiDiGraph, account_id: str, depth: int = 2) -> dict[str, int]:
    """Breadth-first exploration of reachable accounts, returning hop distance."""
    if account_id not in graph:
        return {}
    seen: dict[str, int] = {account_id: 0}
    queue: deque[tuple[str, int]] = deque([(account_id, 0)])
    while queue:
        node, level = queue.popleft()
        if level >= depth:
            continue
        neighbours = set(graph.successors(node)) | set(graph.predecessors(node))
        for neighbour in neighbours:
            if neighbour not in seen:
                seen[neighbour] = level + 1
                queue.append((neighbour, level + 1))
    return seen


def dfs_paths(
    graph: nx.MultiDiGraph,
    source: str,
    target: str | None = None,
    max_depth: int = 4,
    max_paths: int = 8,
) -> list[list[str]]:
    """Depth-first search for multi-hop fund-flow paths."""
    if source not in graph:
        return []
    results: list[list[str]] = []
    stack: list[tuple[str, list[str]]] = [(source, [source])]
    while stack and len(results) < max_paths:
        node, path = stack.pop()
        if len(path) - 1 >= max_depth:
            continue
        for neighbour in graph.successors(node):
            if neighbour in path:
                continue
            new_path = path + [neighbour]
            if target is None and len(new_path) >= 3:
                results.append(new_path)
            elif target is not None and neighbour == target:
                results.append(new_path)
            elif len(new_path) < max_depth + 1:
                stack.append((neighbour, new_path))
            if len(results) >= max_paths:
                break
    return results


def cycles_through(graph: nx.MultiDiGraph, account_id: str, max_length: int = 5, limit: int = 10) -> list[list[str]]:
    """Cycle detection restricted to cycles containing the account (bounded DFS)."""
    cycles: list[list[str]] = []
    seen_signatures: set[tuple[str, ...]] = set()

    def walk(path: list[str]) -> None:
        if len(cycles) >= limit or len(path) > max_length:
            return
        node = path[-1]
        for neighbour in graph.successors(node):
            if neighbour == account_id and len(path) >= 2:
                signature = tuple(sorted(path))
                if signature not in seen_signatures:
                    seen_signatures.add(signature)
                    cycles.append(path + [account_id])
            elif neighbour not in path:
                walk(path + [neighbour])

    walk([account_id])
    return cycles


def all_cycles(graph: nx.MultiDiGraph, max_length: int = 5, limit: int = 40) -> list[list[str]]:
    found: list[list[str]] = []
    signature: set[tuple[str, ...]] = set()
    if graph.number_of_nodes() > 400:
        candidates = [n for n, d in graph.degree() if d >= 2]
    else:
        candidates = list(graph.nodes)
    for node in candidates:
        for cycle in cycles_through(graph, node, max_length=max_length, limit=4):
            key = tuple(sorted(set(cycle)))
            if key not in signature:
                signature.add(key)
                found.append(cycle)
        if len(found) >= limit:
            break
    return found


def degree_centrality(graph: nx.MultiDiGraph) -> dict[str, float]:
    if graph.number_of_nodes() == 0:
        return {}
    directed = nx.DiGraph(graph)
    raw = nx.degree_centrality(directed)
    return {node: round(value, 4) for node, value in sorted(raw.items(), key=lambda kv: kv[1], reverse=True)}


def intermediary_accounts(graph: nx.MultiDiGraph, account_id: str) -> list[dict]:
    """Accounts that both receive from and pay to the given account's network."""
    if account_id not in graph:
        return []
    result = []
    for node in set(graph.predecessors(account_id)):
        inbound = graph.get_edge_data(node, account_id) or {}
        outbound = graph.get_edge_data(account_id, node) or {}
        if outbound:
            result.append(
                {
                    "account_id": node,
                    "incoming_transactions": len(inbound),
                    "outgoing_transactions": len(outbound),
                    "loop": True,
                }
            )
    return result


def temporal_sequences(graph: nx.MultiDiGraph, account_id: str, window_minutes: int = 120) -> list[dict]:
    """Inbound transfer followed by an outbound transfer inside the window."""
    if account_id not in graph:
        return []
    inbound: list[tuple[datetime, str, float]] = []
    for predecessor, _, data in graph.in_edges(account_id, data=True):
        inbound.append((data.get("timestamp"), predecessor, data.get("amount", 0.0)))
    outbound = [
        (data.get("timestamp"), successor, data.get("amount", 0.0), data.get("id"))
        for _, successor, data in graph.out_edges(account_id, data=True)
    ]
    sequences = []
    for out_ts, successor, out_amount, tx_id in sorted(outbound):
        if out_ts is None:
            continue
        recent = [
            (in_ts, sender, amount)
            for in_ts, sender, amount in inbound
            if in_ts is not None and timedelta(0) <= (out_ts - in_ts) <= timedelta(minutes=window_minutes)
        ]
        if not recent:
            continue
        in_ts, sender, in_amount = max(recent, key=lambda item: item[0])
        sequences.append(
            {
                "inbound_from": sender,
                "outbound_to": successor,
                "inbound_amount": round(in_amount, 2),
                "outbound_amount": round(out_amount, 2),
                "holding_minutes": round((out_ts - in_ts).total_seconds() / 60, 1),
                "forwarded_ratio": round(out_amount / max(in_amount, 1.0), 4),
                "transaction_id": tx_id,
            }
        )
    return sequences


def amount_correlation(graph: nx.MultiDiGraph, account_id: str) -> float:
    """Similarity between total inbound and total outbound value (0-1)."""
    if account_id not in graph:
        return 0.0
    in_total = sum(d.get("amount", 0.0) for _, _, d in graph.in_edges(account_id, data=True))
    out_total = sum(d.get("amount", 0.0) for _, _, d in graph.out_edges(account_id, data=True))
    if in_total <= 0 or out_total <= 0:
        return 0.0
    return round(min(in_total, out_total) / max(in_total, out_total), 4)


# --------------------------------------------------------------------------- #
# Scoring + payloads
# --------------------------------------------------------------------------- #
def network_risk(graph: nx.MultiDiGraph, account_id: str) -> dict[str, Any]:
    """Network component of the risk score (0-100) with human-readable reasons."""
    if account_id not in graph:
        return {"score": 0.0, "reasons": [], "metrics": {}}

    predecessors = list(graph.predecessors(account_id))
    successors = list(graph.successors(account_id))
    cycles = cycles_through(graph, account_id, max_length=5, limit=6)
    sequences = temporal_sequences(graph, account_id, window_minutes=180)
    rapid = [s for s in sequences if s["holding_minutes"] <= 120 and s["forwarded_ratio"] >= 0.5]
    cross_border = sum(
        1 for _, _, data in graph.out_edges(account_id, data=True) if data.get("is_cross_border")
    )
    centrality = degree_centrality(graph).get(account_id, 0.0)
    loops = intermediary_accounts(graph, account_id)

    score = 0.0
    reasons: list[dict] = []

    if cycles:
        contribution = min(38.0, 18.0 + 6.0 * len(cycles))
        score += contribution
        reasons.append(
            {
                "code": "CIRCULAR_FLOW",
                "label": "Circular fund flow detected",
                "detail": f"{len(cycles)} transaction cycle(s) return funds to this account.",
                "weight": round(contribution, 2),
            }
        )
    if len(predecessors) >= 3:
        contribution = min(18.0, len(predecessors) * 3.0)
        score += contribution
        reasons.append(
            {
                "code": "FAN_IN",
                "label": "Multiple funding accounts",
                "detail": f"{len(predecessors)} distinct accounts send funds into this account.",
                "weight": round(contribution, 2),
            }
        )
    if rapid:
        contribution = min(24.0, 10.0 + 5.0 * len(rapid))
        score += contribution
        reasons.append(
            {
                "code": "RAPID_DISPERSAL",
                "label": "Rapid onward forwarding",
                "detail": (
                    f"{len(rapid)} inbound transfer(s) were forwarded within 3 hours, "
                    f"retaining little balance."
                ),
                "weight": round(contribution, 2),
            }
        )
    if cross_border >= 2:
        contribution = min(10.0, cross_border * 2.0)
        score += contribution
        reasons.append(
            {
                "code": "CROSS_BORDER",
                "label": "Cross-border exposure",
                "detail": f"{cross_border} cross-border outbound transfers on record.",
                "weight": round(contribution, 2),
            }
        )
    if loops:
        contribution = min(12.0, 6.0 * len(loops))
        score += contribution
        reasons.append(
            {
                "code": "INTERMEDIARY_LOOP",
                "label": "Intermediary accounts with two-way flow",
                "detail": f"{len(loops)} counterparties both send to and receive from this account.",
                "weight": round(contribution, 2),
            }
        )
    if len(successors) >= 6:
        contribution = min(8.0, len(successors) * 0.9)
        score += contribution
        reasons.append(
            {
                "code": "FAN_OUT",
                "label": "High fan-out",
                "detail": f"Funds are distributed to {len(successors)} distinct accounts.",
                "weight": round(contribution, 2),
            }
        )
    score = round(min(score, 100.0), 2)

    return {
        "score": score,
        "reasons": reasons,
        "metrics": {
            "cycles": len(cycles),
            "cycle_paths": cycles[:4],
            "funding_accounts": len(predecessors),
            "distribution_accounts": len(successors),
            "rapid_sequences": len(rapid),
            "cross_border_outflows": cross_border,
            "degree_centrality": round(centrality, 4),
            "amount_correlation": amount_correlation(graph, account_id),
            "intermediaries": [item["account_id"] for item in loops[:6]],
        },
    }


def account_payload(graph: nx.MultiDiGraph, account_id: str, depth: int = 2) -> dict:
    distances = bfs_connected(graph, account_id, depth=depth)
    sub = graph.subgraph(distances.keys())
    payload = graph_payload(sub, highlight=[account_id])
    payload.update(
        {
            "center": account_id,
            "depth": depth,
            "hop_distances": distances,
            "paths": dfs_paths(graph, account_id, max_depth=3, max_paths=6),
            "cycles": cycles_through(graph, account_id, limit=5),
            "temporal_sequences": temporal_sequences(graph, account_id)[:10],
            "risk": network_risk(graph, account_id),
            "disclaimer": DISCLAIMER,
        }
    )
    return payload


def graph_payload(graph: nx.MultiDiGraph, *, highlight: list[str] | None = None) -> dict:
    highlight = highlight or []
    nodes = []
    for node, data in graph.nodes(data=True):
        degree = graph.degree(node)
        risk = max(
            [d.get("risk_score", 0.0) or 0.0 for _, _, d in graph.out_edges(node, data=True)]
            + [d.get("risk_score", 0.0) or 0.0 for _, _, d in graph.in_edges(node, data=True)]
            + [0.0]
        )
        nodes.append(
            {
                "id": node,
                "label": data.get("label", node),
                "country": data.get("country", ""),
                "account_type": data.get("account_type", "personal"),
                "kyc_status": data.get("kyc_status", "verified"),
                "risk": round(float(risk), 2),
                "degree": int(degree),
                "highlighted": node in highlight,
            }
        )
    edges = []
    for u, v, key, data in graph.edges(keys=True, data=True):
        ts = data.get("timestamp")
        edges.append(
            {
                "id": data.get("id", key),
                "source": u,
                "target": v,
                "amount": data.get("amount", 0.0),
                "currency": data.get("currency", "USD"),
                "timestamp": ts.isoformat() if isinstance(ts, datetime) else str(ts),
                "tx_type": data.get("tx_type", "transfer"),
                "country": data.get("country", ""),
                "is_cross_border": bool(data.get("is_cross_border")),
                "risk": round(float(data.get("risk_score", 0.0) or 0.0), 2),
                "scenario": data.get("scenario", ""),
            }
        )
    return {
        "nodes": nodes,
        "edges": edges,
        "stats": {
            "accounts": graph.number_of_nodes(),
            "transactions": graph.number_of_edges(),
            "cross_border": sum(1 for e in edges if e["is_cross_border"]),
        },
        "disclaimer": DISCLAIMER,
    }


def analyze_network(graph: nx.MultiDiGraph) -> dict:
    centrality = degree_centrality(graph)
    cycles = all_cycles(graph, max_length=4, limit=30)
    high_risk = [
        node
        for node, _ in sorted(centrality.items(), key=lambda kv: kv[1], reverse=True)[:10]
    ]
    return {
        "accounts": graph.number_of_nodes(),
        "transactions": graph.number_of_edges(),
        "cycles": cycles,
        "cycle_count": len(cycles),
        "top_centrality": [
            {"account_id": node, "centrality": value} for node, value in list(centrality.items())[:10]
        ],
        "analyzed_accounts": high_risk,
        "disclaimer": DISCLAIMER,
    }
