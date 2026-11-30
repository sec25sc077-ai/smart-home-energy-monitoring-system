"""Inference + unified risk-scoring service.

Both detection mechanisms are combined here:
  B (behavioural) -> Isolation Forest + robust statistics
  G (graph)       -> NetworkX network risk
  T (temporal)    -> deviation, frequency, holding time, splitting
  I (identity)    -> KYC + source-of-funds consistency

R = w1*B + w2*G + w3*T + w4*I, with weights from settings_service.
The result is an investigation priority, not a declaration of guilt.
"""
from __future__ import annotations

import json
import logging
import math
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from app.config import settings
from app.graph.network import (
    DISCLAIMER,
    account_payload,
    load_graph,
    network_risk,
    validate_graph,
)
from app.ml.features import (
    FEATURE_DESCRIPTIONS,
    IF_FEATURES,
    XGB_FEATURES,
    build_features,
    model_matrix,
)
from app.ml.pipeline import get_registry
from app.models import Account, FinancialProfile, RiskAlert, RiskAssessment, Transaction
from app.services.settings_service import category_for, get_thresholds, get_weights

logger = logging.getLogger("trustnet.analysis")

DISCLAIMER_TEXT = (
    "Risk scores are investigation priorities produced by statistical models on "
    "simulated data. They are not proof of wrongdoing and require human review."
)


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _json_scalar(value: Any) -> Any:
    """Convert numpy/pandas scalars into JSON-safe primitives."""
    if value is None:
        return None
    if isinstance(value, (np.bool_, bool)):
        return bool(value)
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        number = float(value)
        return None if math.isnan(number) or math.isinf(number) else round(number, 4)
    if isinstance(value, (pd.Timestamp, datetime)):
        return value.isoformat()
    return value


def _feature_payload(row: pd.Series) -> dict[str, Any]:
    return {
        key: _json_scalar(row[key])
        for key in FEATURE_DESCRIPTIONS
        if key in row.index
    }


def _accounts_frame(db: Session) -> pd.DataFrame:
    rows = [
        {
            "id": a.id,
            "verified_income": a.verified_income,
            "available_funds": a.available_funds,
            "savings": a.savings,
            "country": a.country,
            "kyc_status": a.kyc_status,
        }
        for a in db.query(Account).all()
    ]
    return pd.DataFrame(rows).set_index("id") if rows else pd.DataFrame(
        columns=["verified_income", "available_funds", "savings", "country", "kyc_status"]
    )


def _tx_frame(db: Session, *, since: datetime | None = None, account_id: str | None = None) -> pd.DataFrame:
    query = db.query(Transaction)
    if since is not None:
        query = query.filter(Transaction.timestamp >= since)
    if account_id is not None:
        query = query.filter(
            (Transaction.sender_id == account_id) | (Transaction.receiver_id == account_id)
        )
    rows = [
        {
            "id": t.id,
            "sender_id": t.sender_id,
            "receiver_id": t.receiver_id,
            "amount": t.amount,
            "currency": t.currency,
            "timestamp": t.timestamp,
            "sender_country": t.sender_country,
            "receiver_country": t.receiver_country,
            "scenario": t.scenario,
        }
        for t in query.order_by(Transaction.timestamp.asc()).all()
    ]
    return pd.DataFrame(rows)


# --------------------------------------------------------------------------- #
# Scoring helpers
# --------------------------------------------------------------------------- #
def _temporal_score(features: dict[str, Any], thresholds: dict) -> tuple[float, list[dict]]:
    deviation = abs(float(features.get("amount_deviation", 0.0)))
    frequency = float(features.get("frequency_ratio", 0.0))
    split = int(features.get("split_indicator", 0))
    dormant = int(features.get("dormant_reactivation", 0))
    holding = float(features.get("holding_time_hours", 72.0))

    score = 0.0
    reasons: list[dict] = []

    deviation_component = min(38.0, deviation * 7.5)
    if deviation_component > 4:
        score += deviation_component
        reasons.append(
            {
                "code": "AMOUNT_DEVIATION",
                "label": "Amount far from personal baseline",
                "detail": (
                    f"Amount is {deviation:.1f} robust standard deviations from the account's "
                    f"prior median transfer."
                ),
                "weight": round(deviation_component, 2),
            }
        )
    if frequency > 1.6:
        component = min(24.0, (frequency - 1.0) * 14)
        score += component
        reasons.append(
            {
                "code": "ACTIVITY_SPIKE",
                "label": "Transfer frequency spike",
                "detail": f"7-day activity is {frequency:.1f}x the account's historical weekly rate.",
                "weight": round(component, 2),
            }
        )
    if split >= 2:
        component = min(20.0, split * 4.0)
        score += component
        reasons.append(
            {
                "code": "SPLIT_PATTERN",
                "label": "Similar-value transfers in a short window",
                "detail": f"{split} transfers of comparable value occurred within 6 hours.",
                "weight": round(component, 2),
            }
        )
    if dormant:
        score += 8
        reasons.append(
            {
                "code": "DORMANT_REACTIVATION",
                "label": "Dormant account reactivated",
                "detail": "No activity for more than 30 days before this transfer.",
                "weight": 8.0,
            }
        )
    if 0 < holding <= 2:
        component = 12.0
        score += component
        reasons.append(
            {
                "code": "SHORT_HOLDING_TIME",
                "label": "Short holding time",
                "detail": f"Outbound transfer occurred {holding:.1f}h after the last inbound transfer.",
                "weight": component,
            }
        )
    return min(score, 100.0), reasons


def _identity_score(account: Account | None, features: dict[str, Any]) -> tuple[float, list[dict]]:
    score = 0.0
    reasons: list[dict] = []
    consistency = float(features.get("source_consistency", 1.0))
    if account is not None:
        if account.kyc_status == "unverified":
            score += 35
            reasons.append(
                {
                    "code": "KYC_UNVERIFIED",
                    "label": "KYC not verified",
                    "detail": "Account identity verification is incomplete (simulated KYC).",
                    "weight": 35.0,
                }
            )
        elif account.kyc_status == "pending":
            score += 18
            reasons.append(
                {
                    "code": "KYC_PENDING",
                    "label": "KYC review pending",
                    "detail": "Simulated identity verification is still pending.",
                    "weight": 18.0,
                }
            )
    mismatch = (1.0 - consistency) * 65
    if mismatch > 8:
        score += mismatch
        reasons.append(
            {
                "code": "SOURCE_OF_FUNDS_MISMATCH",
                "label": "Amount inconsistent with declared resources",
                "detail": (
                    "Transfer size is large relative to the simulated verified income, "
                    "available funds and savings on file (confidence "
                    f"{consistency:.2f})."
                ),
                "weight": round(mismatch, 2),
            }
        )
    return min(score, 100.0), reasons


def _score_frame(
    features: pd.DataFrame,
    accounts: pd.DataFrame,
    graph_scores: dict[str, dict] | None = None,
) -> pd.DataFrame:
    registry = get_registry()
    if registry.iforest is None or registry.xgb is None:
        raise RuntimeError("ML models are not loaded")
    X_if = model_matrix(features, IF_FEATURES)
    X_xgb = model_matrix(features, XGB_FEATURES)
    features = features.copy()
    features["if_score"] = registry.iforest.score(X_if)
    features["xgb_probability"] = registry.xgb.predict_proba(X_xgb)
    features["if_anomaly"] = (registry.iforest.predict(X_if) == -1).astype(int)
    if registry.autoencoder is not None:
        features["autoencoder_score"] = registry.autoencoder.score(X_if)
    else:
        features["autoencoder_score"] = np.nan
    return features


def _assess_row(
    db: Session,
    features: dict[str, Any],
    account: Account | None,
    weights: dict[str, float],
    thresholds: dict[str, float],
    graph: Any = None,
    account_id: str | None = None,
    network_cache: dict[str, dict] | None = None,
) -> dict[str, Any]:
    behaviour_reasons: list[dict] = []
    if_score = float(features.get("if_score", 0.0))
    xgb_prob = float(features.get("xgb_probability", 0.0))

    registry = get_registry()
    model_explanation = registry.iforest.explain_row(features) if registry.iforest else []

    # Behaviour score blends the calibrated anomaly percentile with the
    # supervised probability so neither single model dominates.
    behaviour = 0.6 * if_score + 0.4 * (xgb_prob * 100.0)
    if if_score >= 85:
        behaviour_reasons.append(
            {
                "code": "ISOLATION_FOREST",
                "label": "Behavioural outlier",
                "detail": f"Isolation Forest anomaly percentile {if_score:.0f}/100 (not a probability).",
                "weight": round(if_score * 0.35, 2),
            }
        )
    if xgb_prob >= 0.5:
        behaviour_reasons.append(
            {
                "code": "XGBOOST_PATTERN",
                "label": "Pattern matches suspicious typologies",
                "detail": f"XGBoost probability {xgb_prob:.2f} for suspicious transaction patterns.",
                "weight": round(xgb_prob * 35, 2),
            }
        )

    temporal, temporal_reasons = _temporal_score(features, thresholds)
    identity, identity_reasons = _identity_score(account, features)

    if graph is not None and account_id:
        if network_cache is not None and account_id in network_cache:
            network = network_cache[account_id]
        else:
            network = network_risk(graph, account_id)
            if network_cache is not None:
                network_cache[account_id] = network
    else:
        network = {"score": 0.0, "reasons": []}

    overall = (
        weights["behaviour"] * behaviour
        + weights["graph"] * network["score"]
        + weights["temporal"] * temporal
        + weights["identity"] * identity
    )
    category = category_for(overall, thresholds)
    reasons = behaviour_reasons + network["reasons"] + temporal_reasons + identity_reasons

    return {
        "behaviour_score": round(behaviour, 2),
        "graph_score": round(network["score"], 2),
        "temporal_score": round(temporal, 2),
        "identity_score": round(identity, 2),
        "overall": round(overall, 2),
        "category": category,
        "weights": weights,
        "reasons": reasons,
        "model_outputs": {
            "isolation_forest_score": round(if_score, 2),
            "isolation_forest_anomaly": int(features.get("if_anomaly", 0)),
            "isolation_forest_top_features": model_explanation,
            "xgboost_probability": round(xgb_prob, 4),
            "xgboost_prediction": int(xgb_prob >= settings.xgb_threshold),
            "autoencoder_score": (
                round(float(features["autoencoder_score"]), 2)
                if features.get("autoencoder_score") == features.get("autoencoder_score")
                else None
            ),
        },
        "network": network,
        "disclaimer": DISCLAIMER_TEXT,
    }


# --------------------------------------------------------------------------- #
# Public service functions
# --------------------------------------------------------------------------- #
def analyse_account(db: Session, account_id: str, *, persist: bool = True) -> dict[str, Any]:
    account = db.get(Account, account_id)
    if account is None:
        raise LookupError(f"Account {account_id} not found")

    accounts = _accounts_frame(db)
    tx_frame = _tx_frame(db, since=_now() - timedelta(days=400))
    if tx_frame.empty:
        return {
            "account_id": account_id,
            "overall": 0.0,
            "category": "low",
            "behaviour_score": 0.0,
            "graph_score": 0.0,
            "temporal_score": 0.0,
            "identity_score": 0.0,
            "weights": {},
            "reasons": [],
            "features": {},
            "model_outputs": {},
            "disclaimer": DISCLAIMER_TEXT,
        }

    features = build_features(tx_frame, accounts)
    features = _score_frame(features, accounts)
    sender_rows = features[features["sender_id"] == account_id]
    if sender_rows.empty:
        latest = features.iloc[[-1]].copy()
    else:
        latest = sender_rows.sort_values("timestamp").iloc[[-1]].copy()

    graph = validate_graph(load_graph(db, since=_now() - timedelta(days=30)))
    weights = get_weights(db)
    thresholds = get_thresholds(db)
    row = latest.iloc[0]
    assessment = _assess_row(
        db, row.to_dict(), account, weights, thresholds, graph=graph, account_id=account_id
    )
    assessment["account_id"] = account_id
    assessment["features"] = _feature_payload(row)

    if persist:
        db.add(
            RiskAssessment(
                account_id=account_id,
                transaction_id=str(row["id"]),
                behaviour_score=assessment["behaviour_score"],
                graph_score=assessment["graph_score"],
                temporal_score=assessment["temporal_score"],
                identity_score=assessment["identity_score"],
                overall=assessment["overall"],
                category=assessment["category"],
                weights=weights,
                detail={
                    "reasons": assessment["reasons"],
                    "model_outputs": assessment["model_outputs"],
                    "features": assessment["features"],
                },
            )
        )
        db.commit()
        maybe_create_alert(db, account, assessment, row["id"], row["amount"])
    return assessment


def analyse_transaction(db: Session, transaction: Transaction, *, persist: bool = True) -> dict[str, Any]:
    """Incremental scoring path used for live simulation and manual submissions."""
    account = db.get(Account, transaction.sender_id)
    accounts = _accounts_frame(db)
    since = transaction.timestamp - timedelta(days=60)
    tx_frame = _tx_frame(db, since=since)
    if transaction.id not in set(tx_frame["id"]):
        tx_frame = pd.concat(
            [
                tx_frame,
                pd.DataFrame(
                    [
                        {
                            "id": transaction.id,
                            "sender_id": transaction.sender_id,
                            "receiver_id": transaction.receiver_id,
                            "amount": transaction.amount,
                            "currency": transaction.currency,
                            "timestamp": transaction.timestamp,
                            "sender_country": transaction.sender_country,
                            "receiver_country": transaction.receiver_country,
                            "scenario": transaction.scenario,
                        }
                    ]
                ),
            ],
            ignore_index=True,
        )
    features = build_features(tx_frame, accounts)
    features = _score_frame(features, accounts)
    latest = features[features["id"] == transaction.id]
    if latest.empty:
        latest = features.tail(1)
    row = latest.iloc[0]

    graph = validate_graph(load_graph(db, since=_now() - timedelta(days=30)))
    weights = get_weights(db)
    thresholds = get_thresholds(db)
    assessment = _assess_row(
        db, row.to_dict(), account, weights, thresholds, graph=graph, account_id=transaction.sender_id
    )
    assessment["account_id"] = transaction.sender_id
    assessment["transaction_id"] = transaction.id
    assessment["features"] = _feature_payload(row)

    transaction.risk_score = assessment["overall"]
    transaction.risk_category = assessment["category"]

    if persist:
        db.add(
            RiskAssessment(
                account_id=transaction.sender_id,
                transaction_id=transaction.id,
                behaviour_score=assessment["behaviour_score"],
                graph_score=assessment["graph_score"],
                temporal_score=assessment["temporal_score"],
                identity_score=assessment["identity_score"],
                overall=assessment["overall"],
                category=assessment["category"],
                weights=weights,
                detail={
                    "reasons": assessment["reasons"],
                    "model_outputs": assessment["model_outputs"],
                    "features": assessment["features"],
                },
            )
        )
        db.commit()
        maybe_create_alert(db, account, assessment, transaction.id, transaction.amount)
    return assessment


def analyse_transactions(
    db: Session, transactions: list[Transaction], *, persist: bool = True
) -> list[dict[str, Any]]:
    """Score a burst of transactions in one feature/graph pass (live simulation)."""
    if not transactions:
        return []
    accounts = _accounts_frame(db)
    since = min(t.timestamp for t in transactions) - timedelta(days=60)
    tx_frame = _tx_frame(db, since=since)
    existing = set(tx_frame["id"]) if not tx_frame.empty else set()
    extra = pd.DataFrame(
        [
            {
                "id": t.id,
                "sender_id": t.sender_id,
                "receiver_id": t.receiver_id,
                "amount": t.amount,
                "currency": t.currency,
                "timestamp": t.timestamp,
                "sender_country": t.sender_country,
                "receiver_country": t.receiver_country,
                "scenario": t.scenario,
            }
            for t in transactions
            if t.id not in existing
        ]
    )
    if not extra.empty:
        tx_frame = pd.concat([tx_frame, extra], ignore_index=True) if not tx_frame.empty else extra
    if tx_frame.empty:
        return []

    features = _score_frame(build_features(tx_frame, accounts), accounts)
    graph = validate_graph(load_graph(db, since=_now() - timedelta(days=30)))
    weights = get_weights(db)
    thresholds = get_thresholds(db)
    cache: dict[str, dict] = {}
    results: list[dict[str, Any]] = []

    for transaction in transactions:
        rows = features[features["id"] == transaction.id]
        if rows.empty:
            continue
        row = rows.iloc[0]
        assessment = _assess_row(
            db,
            row.to_dict(),
            db.get(Account, transaction.sender_id),
            weights,
            thresholds,
            graph=graph,
            account_id=transaction.sender_id,
            network_cache=cache,
        )
        assessment["account_id"] = transaction.sender_id
        assessment["transaction_id"] = transaction.id
        assessment["features"] = _feature_payload(row)
        transaction.risk_score = assessment["overall"]
        transaction.risk_category = assessment["category"]
        results.append(assessment)
        if persist:
            db.add(
                RiskAssessment(
                    account_id=transaction.sender_id,
                    transaction_id=transaction.id,
                    behaviour_score=assessment["behaviour_score"],
                    graph_score=assessment["graph_score"],
                    temporal_score=assessment["temporal_score"],
                    identity_score=assessment["identity_score"],
                    overall=assessment["overall"],
                    category=assessment["category"],
                    weights=weights,
                    detail={
                        "reasons": assessment["reasons"],
                        "model_outputs": assessment["model_outputs"],
                    },
                )
            )
    if persist:
        db.commit()
        for transaction, assessment in zip(transactions, results):
            maybe_create_alert(
                db,
                db.get(Account, transaction.sender_id),
                assessment,
                transaction.id,
                transaction.amount,
            )
    return results


def batch_analyse(db: Session, *, limit: int | None = None) -> dict[str, Any]:
    """Score the whole corpus with the same feature pipeline (seed / network run)."""
    accounts = _accounts_frame(db)
    tx_frame = _tx_frame(db)
    if tx_frame.empty or accounts.empty:
        return {"transactions_scored": 0, "alerts": 0}
    if limit:
        tx_frame = tx_frame.tail(limit).reset_index(drop=True)

    features = build_features(tx_frame, accounts)
    features = _score_frame(features, accounts)
    graph = validate_graph(load_graph(db))
    weights = get_weights(db)
    thresholds = get_thresholds(db)
    registry = get_registry()

    transactions = {t.id: t for t in db.query(Transaction).filter(Transaction.id.in_(features["id"].tolist())).all()}
    account_map = {a.id: a for a in db.query(Account).all()}

    alerts_created = 0
    assessments: list[RiskAssessment] = []
    per_account_best: dict[str, tuple[float, Transaction, dict]] = {}
    network_cache = {a.id: network_risk(graph, a.id) for a in account_map.values()}

    for row in features.itertuples(index=False):
        tx = transactions.get(row.id)
        if tx is None:
            continue
        assessment = _assess_row(
            db,
            row._asdict(),
            account_map.get(tx.sender_id),
            weights,
            thresholds,
            graph=graph,
            account_id=tx.sender_id,
            network_cache=network_cache,
        )
        tx.risk_score = assessment["overall"]
        tx.risk_category = assessment["category"]
        assessments.append(
            RiskAssessment(
                account_id=tx.sender_id,
                transaction_id=tx.id,
                behaviour_score=assessment["behaviour_score"],
                graph_score=assessment["graph_score"],
                temporal_score=assessment["temporal_score"],
                identity_score=assessment["identity_score"],
                overall=assessment["overall"],
                category=assessment["category"],
                weights=weights,
                detail={
                    "reasons": assessment["reasons"],
                    "model_outputs": assessment["model_outputs"],
                },
            )
        )
        best = per_account_best.get(tx.sender_id)
        if best is None or assessment["overall"] > best[0]:
            per_account_best[tx.sender_id] = (assessment["overall"], tx, assessment)

    db.add_all(assessments)
    db.commit()

    for account_id, (score, tx, assessment) in per_account_best.items():
        if score >= thresholds["alert_threshold"]:
            alert = maybe_create_alert(
                db, account_map.get(account_id), assessment, tx.id, tx.amount, force=True
            )
            if alert is not None:
                alerts_created += 1

    return {
        "transactions_scored": int(len(features)),
        "alerts": alerts_created,
        "accounts_scored": len(per_account_best),
        "model_version": registry.metadata.get("model_version", "trustnet-1.0.0"),
    }


def maybe_create_alert(
    db: Session,
    account: Account | None,
    assessment: dict[str, Any],
    transaction_id: str | None,
    amount: float,
    *,
    force: bool = False,
) -> RiskAlert | None:
    thresholds = get_thresholds(db)
    if assessment["overall"] < thresholds["alert_threshold"]:
        return None
    if account is None:
        return None

    existing = (
        db.query(RiskAlert)
        .filter(RiskAlert.account_id == account.id, RiskAlert.status.in_(["open", "reviewing"]))
        .order_by(RiskAlert.created_at.desc())
        .first()
    )
    reasons = assessment["reasons"]
    top = reasons[0]["label"] if reasons else "Composite model risk"
    title = f"{assessment['category'].capitalize()} risk — {top.lower()}"
    summary = (
        f"Account {account.id} ({account.holder_name}) scored {assessment['overall']:.1f}/100 "
        f"({assessment['category']}) on transaction {transaction_id or 'n/a'} for "
        f"{amount:,.2f} {account.currency}. "
        f"Behaviour {assessment['behaviour_score']:.0f}, network {assessment['graph_score']:.0f}, "
        f"temporal {assessment['temporal_score']:.0f}, identity {assessment['identity_score']:.0f}."
    )
    factors = {
        "behaviour": assessment["behaviour_score"],
        "graph": assessment["graph_score"],
        "temporal": assessment["temporal_score"],
        "identity": assessment["identity_score"],
        "weights": assessment["weights"],
        "model_outputs": assessment["model_outputs"],
    }

    if existing is not None and not force:
        existing.risk_score = max(existing.risk_score, assessment["overall"])
        existing.category = assessment["category"]
        existing.reasons = reasons
        existing.factors = factors
        existing.summary = summary
        existing.updated_at = _now()
        db.commit()
        return existing

    alert = RiskAlert(
        id=f"ALT-{secrets.token_hex(4).upper()}",
        account_id=account.id,
        transaction_id=transaction_id,
        risk_score=assessment["overall"],
        category=assessment["category"],
        status="open",
        title=title[:200],
        summary=summary,
        reasons=reasons,
        factors=factors,
        transaction_ids=[transaction_id] if transaction_id else [],
        model_version="trustnet-1.0.0",
    )
    db.add(alert)
    db.commit()
    return alert


def alert_context(db: Session, alert: RiskAlert) -> dict[str, Any]:
    """Evidence bundle for the AI assistant / investigation view."""
    account = db.get(Account, alert.account_id)
    tx_ids = list(alert.transaction_ids or [])
    transactions = (
        db.query(Transaction).filter(Transaction.id.in_(tx_ids)).all() if tx_ids else []
    )
    recent = (
        db.query(Transaction)
        .filter(
            (Transaction.sender_id == alert.account_id)
            | (Transaction.receiver_id == alert.account_id)
        )
        .order_by(Transaction.timestamp.desc())
        .limit(12)
        .all()
    )
    graph = validate_graph(load_graph(db, since=_now() - timedelta(days=90)))
    network = network_risk(graph, alert.account_id)
    network_payload = account_payload(graph, alert.account_id, depth=2)
    account_summary = {
        "id": account.id if account else alert.account_id,
        "holder": account.holder_name if account else "unknown",
        "country": account.country if account else "unknown",
        "kyc_status": account.kyc_status if account else "unknown",
        "verified_income": account.verified_income if account else 0,
        "account_type": account.account_type if account else "personal",
    }
    return {
        "alert": {
            "id": alert.id,
            "risk_score": alert.risk_score,
            "category": alert.category,
            "title": alert.title,
            "summary": alert.summary,
            "reasons": alert.reasons,
            "factors": alert.factors,
            "status": alert.status,
            "created_at": alert.created_at.isoformat(),
        },
        "account": account_summary,
        "transactions": [
            {
                "id": t.id,
                "sender": t.sender_id,
                "receiver": t.receiver_id,
                "amount": t.amount,
                "currency": t.currency,
                "timestamp": t.timestamp.isoformat(),
                "type": t.tx_type,
                "cross_border": t.is_cross_border,
                "scenario": t.scenario,
            }
            for t in (transactions or recent)
        ],
        "network": {
            "risk_score": network["score"],
            "cycles": network["metrics"].get("cycles", 0),
            "funding_accounts": network["metrics"].get("funding_accounts", 0),
            "distribution_accounts": network["metrics"].get("distribution_accounts", 0),
            "rapid_sequences": network["metrics"].get("rapid_sequences", 0),
            "paths": network_payload.get("paths", [])[:4],
        },
        "disclaimer": DISCLAIMER_TEXT,
    }


def update_profile(db: Session, account_id: str) -> FinancialProfile | None:
    account = db.get(Account, account_id)
    if account is None:
        return None
    transactions = (
        db.query(Transaction)
        .filter(Transaction.sender_id == account_id)
        .order_by(Transaction.timestamp.asc())
        .all()
    )
    if not transactions:
        return db.get(FinancialProfile, account_id)
    amounts = np.array([t.amount for t in transactions], dtype=float)
    median = float(np.median(amounts))
    mad = float(np.median(np.abs(amounts - median)))
    now = _now()
    profile = db.get(FinancialProfile, account_id) or FinancialProfile(account_id=account_id)
    profile.avg_amount = round(float(amounts.mean()), 2)
    profile.median_amount = round(median, 2)
    profile.mad_amount = round(mad, 2)
    profile.std_amount = round(float(amounts.std(ddof=1)) if len(amounts) > 1 else 0.0, 2)
    profile.max_usual_amount = round(float(amounts.mean() + 3 * (amounts.std(ddof=1) if len(amounts) > 1 else 0)), 2)
    profile.ewm_amount = round(float(pd.Series(amounts).ewm(alpha=0.25, adjust=False).mean().iloc[-1]), 2)
    profile.txn_count = len(transactions)
    profile.daily_count = sum(1 for t in transactions if t.timestamp >= now - timedelta(days=1))
    profile.weekly_count = sum(1 for t in transactions if t.timestamp >= now - timedelta(days=7))
    profile.monthly_count = sum(1 for t in transactions if t.timestamp >= now - timedelta(days=30))
    profile.unique_recipients = len({t.receiver_id for t in transactions})
    profile.recipient_diversity = round(profile.unique_recipients / max(profile.txn_count, 1), 4)
    profile.last_activity_at = transactions[-1].timestamp
    profile.updated_at = now
    db.add(profile)
    db.commit()
    return profile


def dashboard_summary(db: Session) -> dict[str, Any]:
    from sqlalchemy import func

    total_tx = db.query(func.count(Transaction.id)).scalar() or 0
    total_accounts = db.query(func.count(Account.id)).scalar() or 0
    alerts = db.query(func.count(RiskAlert.id)).scalar() or 0
    open_alerts = (
        db.query(func.count(RiskAlert.id)).filter(RiskAlert.status.in_(["open", "reviewing"])).scalar() or 0
    )
    high_risk = (
        db.query(func.count(Transaction.id))
        .filter(Transaction.risk_category.in_(["high", "critical"]))
        .scalar()
        or 0
    )
    cross_border = db.query(func.count(Transaction.id)).filter(Transaction.is_cross_border.is_(True)).scalar() or 0
    volume = db.query(func.coalesce(func.sum(Transaction.amount), 0.0)).scalar() or 0.0

    risk_distribution = {key: 0 for key in ["low", "moderate", "high", "critical"]}
    for category, count in (
        db.query(Transaction.risk_category, func.count(Transaction.id))
        .group_by(Transaction.risk_category)
        .all()
    ):
        if category in risk_distribution:
            risk_distribution[category] = count

    recent_alerts = (
        db.query(RiskAlert).order_by(RiskAlert.created_at.desc()).limit(8).all()
    )
    recent_tx = (
        db.query(Transaction)
        .filter(Transaction.risk_category.in_(["high", "critical"]))
        .order_by(Transaction.timestamp.desc())
        .limit(8)
        .all()
    )
    countries = (
        db.query(Transaction.receiver_country, func.count(Transaction.id), func.sum(Transaction.amount))
        .group_by(Transaction.receiver_country)
        .all()
    )
    paired = (
        db.query(
            Transaction.sender_country,
            Transaction.receiver_country,
            func.count(Transaction.id),
            func.sum(Transaction.amount),
        )
        .filter(Transaction.is_cross_border.is_(True))
        .group_by(Transaction.sender_country, Transaction.receiver_country)
        .order_by(func.sum(Transaction.amount).desc())
        .limit(14)
        .all()
    )
    activity = (
        db.query(
            func.strftime("%Y-%m-%d", Transaction.timestamp).label("day"),
            func.count(Transaction.id),
            func.sum(Transaction.amount),
        )
        .group_by("day")
        .order_by("day")
        .all()
    ) if settings.is_sqlite else (
        db.query(
            func.date_trunc("day", Transaction.timestamp).label("day"),
            func.count(Transaction.id),
            func.sum(Transaction.amount),
        )
        .group_by("day")
        .order_by("day")
        .all()
    )

    return {
        "totals": {
            "transactions": total_tx,
            "accounts": total_accounts,
            "alerts": alerts,
            "open_alerts": open_alerts,
            "high_risk_transactions": high_risk,
            "cross_border_transactions": cross_border,
            "transaction_volume": round(float(volume), 2),
        },
        "risk_distribution": risk_distribution,
        "recent_alerts": [
            {
                "id": a.id,
                "account_id": a.account_id,
                "risk_score": a.risk_score,
                "category": a.category,
                "status": a.status,
                "title": a.title,
                "created_at": a.created_at.isoformat(),
            }
            for a in recent_alerts
        ],
        "recent_suspicious": [
            {
                "id": t.id,
                "sender_id": t.sender_id,
                "receiver_id": t.receiver_id,
                "amount": t.amount,
                "currency": t.currency,
                "country": t.receiver_country,
                "risk_score": t.risk_score,
                "risk_category": t.risk_category,
                "timestamp": t.timestamp.isoformat(),
            }
            for t in recent_tx
        ],
        "countries": [
            {"country": country, "transactions": count, "volume": round(float(amount or 0), 2)}
            for country, count, amount in countries
        ],
        "routes": [
            {
                "from": src,
                "to": dst,
                "transactions": count,
                "volume": round(float(amount or 0), 2),
            }
            for src, dst, count, amount in paired
        ],
        "activity": [
            {"day": str(day), "transactions": count, "volume": round(float(amount or 0), 2)}
            for day, count, amount in activity
        ],
        "model_status": get_registry().status(),
        "disclaimer": DISCLAIMER_TEXT,
        "generated_at": _now().isoformat(),
    }
