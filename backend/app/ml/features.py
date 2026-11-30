"""Financial behaviour feature engineering.

Computes the required amount / frequency / recipient / financial-capacity /
network parameters over rolling 24h, 7d and 30d windows from the sender's
perspective. Every rolling statistic uses only transactions that occurred
*before* the transaction being scored, so inference never sees the future.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Iterable

import numpy as np
import pandas as pd

EPS = 1e-9

# Model 1 (Isolation Forest) feature set.
IF_FEATURES = [
    "amount",
    "avg_amount",
    "amount_deviation",
    "daily_count",
    "weekly_count",
    "cumulative_value",
    "new_recipients",
    "interval_hours",
    "income_to_transfer",
    "recipient_diversity",
]

# Model 2 (XGBoost) feature set.
XGB_FEATURES = [
    "amount_deviation",
    "frequency_ratio",
    "cumulative_value",
    "unique_recipients",
    "new_recipient_flag",
    "split_indicator",
    "holding_time_hours",
    "intermediaries",
    "geo_variation",
    "source_consistency",
]

FEATURE_DESCRIPTIONS = {
    "amount": "Transaction amount in account currency",
    "avg_amount": "Prior average transaction amount for this sender",
    "max_usual_amount": "Prior average + 3 standard deviations",
    "amount_deviation": "Robust z-score of amount vs prior median (MAD based)",
    "zscore": "Classic z-score of amount vs prior mean / stddev",
    "cumulative_value": "Sum of the sender's prior transaction value",
    "daily_count": "Sender transaction count in the previous 24 hours",
    "weekly_count": "Sender transaction count in the previous 7 days",
    "monthly_count": "Sender transaction count in the previous 30 days",
    "interval_hours": "Hours since the sender's previous transaction",
    "dormant_reactivation": "1 when the account was dormant for 30+ days",
    "new_recipients": "New recipients paid in the previous 24 hours",
    "unique_recipients": "Distinct recipients seen before this transaction",
    "recipient_diversity": "Unique recipients / transactions (prior)",
    "new_recipient_flag": "1 if this receiver has never been paid before",
    "recipient_relationship_change": "1 when a new recipient appears within 24h",
    "verified_income": "Simulated verified annual income",
    "income_to_transfer": "Amount as a fraction of monthly verified income",
    "available_funds": "Simulated available funds on file",
    "source_consistency": "1 = consistent with declared resources, 0 = not",
    "intermediaries": "Distinct accounts that funded this sender in 7 days",
    "circular_indicator": "Detects a return edge or shared upstream loop",
    "rapid_dispersal": "1 when recent inflows are forwarded within 2 hours",
    "cross_border_7d": "Cross-border transactions by sender in 7 days",
    "io_correlation": "Similarity of latest inbound amount to this outbound",
    "split_indicator": "Similar-value transfers in the previous 6 hours",
    "holding_time_hours": "Hours between the last inbound transfer and this one",
    "frequency_ratio": "7-day activity vs the sender's historical weekly rate",
    "geo_variation": "Distinct destination countries in the previous 30 days",
}


def _safe_div(a: float, b: float, default: float = 0.0) -> float:
    return float(a) / float(b) if abs(float(b)) > EPS else default


class _SenderState:
    __slots__ = (
        "timestamps",
        "amounts",
        "recipients",
        "last_ts",
        "ewma",
        "incoming",
        "country_history",
    )

    def __init__(self) -> None:
        self.timestamps: list[float] = []
        self.amounts: list[float] = []
        self.recipients: dict[str, float] = {}
        self.last_ts: float | None = None
        self.ewma: float | None = None
        self.incoming: list[tuple[float, float, str]] = []
        self.country_history: list[tuple[float, str]] = []


def build_features(
    transactions: pd.DataFrame,
    accounts: pd.DataFrame,
    *,
    income_lookup: dict[str, float] | None = None,
) -> pd.DataFrame:
    """Return the transaction frame with engineered features appended.

    ``transactions`` must contain: id, sender_id, receiver_id, amount,
    timestamp, sender_country, receiver_country.
    """
    if transactions.empty:
        return transactions.assign(**{name: [] for name in FEATURE_DESCRIPTIONS})

    df = transactions.copy()
    df["timestamp"] = pd.to_datetime(df["timestamp"])
    df = df.sort_values("timestamp", kind="mergesort").reset_index(drop=True)

    income = income_lookup or accounts["verified_income"].to_dict()
    available = accounts["available_funds"].to_dict() if "available_funds" in accounts else {}
    savings = accounts["savings"].to_dict() if "savings" in accounts else {}

    states: dict[str, _SenderState] = defaultdict(_SenderState)
    senders_of: dict[str, set[str]] = defaultdict(set)

    out: list[dict] = []
    alpha = 0.25

    for row in df.itertuples(index=False):
        sender = str(row.sender_id)
        receiver = str(row.receiver_id)
        sender_country = str(row.sender_country)
        receiver_country = str(row.receiver_country)
        ts = pd.Timestamp(row.timestamp).timestamp()
        amount = float(row.amount)
        state = states[sender]

        def count_since(seconds: float) -> int:
            return sum(1 for t in state.timestamps if t >= ts - seconds)

        daily_count = count_since(86_400)
        weekly_count = count_since(7 * 86_400)
        monthly_count = count_since(30 * 86_400)

        prior = state.amounts
        n_prior = len(prior)
        avg_amount = float(np.mean(prior)) if prior else 0.0
        median_amount = float(np.median(prior)) if prior else 0.0
        std_amount = float(np.std(prior, ddof=1)) if n_prior > 1 else 0.0
        mad = float(np.median(np.abs(np.array(prior) - median_amount))) if prior else 0.0
        robust_scale = 1.4826 * mad if mad > EPS else std_amount
        if prior and robust_scale > EPS:
            amount_deviation = (amount - median_amount) / robust_scale
        elif prior and abs(amount - median_amount) > EPS:
            amount_deviation = 5.0 * float(np.sign(amount - median_amount))
        else:
            amount_deviation = 0.0
        zscore = _safe_div(amount - avg_amount, std_amount) if n_prior > 1 else 0.0
        cumulative_value = float(sum(prior))
        max_usual = avg_amount + 3 * std_amount if n_prior > 1 else max(amount, avg_amount)
        interval_hours = (ts - state.last_ts) / 3600 if state.last_ts else 720.0
        dormant = int(state.last_ts is not None and (ts - state.last_ts) > 30 * 86_400)

        new_recipients_24h = sum(
            1 for first in state.recipients.values() if first >= ts - 86_400
        )
        unique_recipients = len(state.recipients)
        recipient_diversity = _safe_div(unique_recipients, max(n_prior, 1))
        new_recipient = int(receiver not in state.recipients)
        relationship_change = int(new_recipient and new_recipients_24h >= 2)

        monthly_income = max(income.get(sender, 0.0), 1.0) / 12.0
        income_to_transfer = amount / monthly_income
        declared_capacity = (
            monthly_income * 2
            + available.get(sender, 0.0) * 0.35
            + savings.get(sender, 0.0) * 0.05
        )
        capacity_ratio = amount / max(declared_capacity, 1.0)
        source_consistency = 1.0 / (1.0 + max(0.0, capacity_ratio - 1.0) ** 1.4)

        recent_in = [(t, a, src) for t, a, src in state.incoming if t >= ts - 72 * 3600]
        holding_time_hours = (ts - recent_in[-1][0]) / 3600 if recent_in else 72.0
        inflow_2h = sum(a for t, a, _ in recent_in if t >= ts - 7200)
        rapid_dispersal = int(
            inflow_2h > 0 and inflow_2h * 0.4 <= amount <= inflow_2h * 1.02
        )
        intermediaries = len({src for t, _, src in state.incoming if t >= ts - 7 * 86_400})

        circular_indicator = int(
            sender in senders_of.get(receiver, set())
            or bool(senders_of.get(sender, set()) & senders_of.get(receiver, set()))
        )

        cross_border_7d = sum(
            1
            for t, country in state.country_history
            if t >= ts - 7 * 86_400 and country != sender_country
        )
        geo_variation = len(
            {country for t, country in state.country_history if t >= ts - 30 * 86_400}
            | ({receiver_country} if receiver_country != sender_country else set())
        )

        mean_inflow = float(np.mean([a for _, a, _ in recent_in])) if recent_in else 0.0
        io_correlation = (
            min(amount, mean_inflow) / max(amount, mean_inflow) if mean_inflow > EPS else 0.0
        )

        split_window = ts - 6 * 3600
        split_indicator = sum(
            1
            for t, a in zip(state.timestamps, state.amounts)
            if t >= split_window and abs(a - amount) <= max(0.12 * amount, 1.0)
        )

        span_days = max((ts - (state.timestamps[0] if state.timestamps else ts)) / 86_400, 0.25)
        historical_weekly_rate = max(n_prior / span_days * 7, 1.0)
        frequency_ratio = weekly_count / historical_weekly_rate

        ewma_before = state.ewma if state.ewma is not None else avg_amount
        state.ewma = amount if state.ewma is None else alpha * amount + (1 - alpha) * state.ewma

        out.append(
            {
                "id": row.id,
                "amount": amount,
                "avg_amount": avg_amount,
                "max_usual_amount": max_usual,
                "amount_deviation": float(amount_deviation),
                "zscore": float(zscore),
                "cumulative_value": cumulative_value,
                "daily_count": daily_count,
                "weekly_count": weekly_count,
                "monthly_count": monthly_count,
                "interval_hours": float(interval_hours),
                "dormant_reactivation": dormant,
                "new_recipients": new_recipients_24h,
                "unique_recipients": unique_recipients,
                "recipient_diversity": float(recipient_diversity),
                "new_recipient_flag": new_recipient,
                "recipient_relationship_change": relationship_change,
                "verified_income": float(income.get(sender, 0.0)),
                "income_to_transfer": float(income_to_transfer),
                "available_funds": float(available.get(sender, 0.0)),
                "source_consistency": float(source_consistency),
                "intermediaries": int(intermediaries),
                "circular_indicator": int(circular_indicator),
                "rapid_dispersal": int(rapid_dispersal),
                "cross_border_7d": int(cross_border_7d),
                "io_correlation": float(io_correlation),
                "split_indicator": int(split_indicator),
                "holding_time_hours": float(holding_time_hours),
                "frequency_ratio": float(frequency_ratio),
                "geo_variation": int(geo_variation),
                "ewma_before": float(ewma_before),
            }
        )

        state.timestamps.append(ts)
        state.amounts.append(amount)
        state.recipients.setdefault(receiver, ts)
        state.last_ts = ts
        state.country_history.append((ts, receiver_country))
        if len(state.country_history) > 500:
            del state.country_history[: len(state.country_history) - 500]
        states[receiver].incoming.append((ts, amount, sender))
        if len(states[receiver].incoming) > 200:
            del states[receiver].incoming[: len(states[receiver].incoming) - 200]
        senders_of[receiver].add(sender)

    features = pd.DataFrame(out)
    # Avoid column collisions with the transaction frame (e.g. "amount").
    features = features.drop(columns=[c for c in features.columns if c in df.columns and c != "id"])
    return df.merge(features, on="id", how="left")


def model_matrix(df: pd.DataFrame, columns: Iterable[str]) -> np.ndarray:
    numeric = df[list(columns)].fillna(0.0).to_numpy(dtype=float)
    return np.nan_to_num(numeric, nan=0.0, posinf=1e6, neginf=-1e6)


def feature_rows(df: pd.DataFrame) -> list[dict]:
    """JSON-serialisable feature dictionaries rounded for display."""
    rows = []
    for record in df[list(FEATURE_DESCRIPTIONS)].to_dict(orient="records"):
        rows.append({
            key: round(float(value), 4) if isinstance(value, (int, float, np.number)) else value
            for key, value in record.items()
        })
    return rows


def summarise_profile(df: pd.DataFrame) -> dict:
    """Aggregate an account's personal financial baseline from its rows."""
    if df.empty:
        return {}
    amounts = df["amount"].astype(float)
    mean = float(amounts.mean())
    std = float(amounts.std(ddof=1)) if len(amounts) > 1 else 0.0
    median = float(amounts.median())
    mad = float((amounts - median).abs().median())
    unique_recipients = int(df["receiver_id"].nunique())
    return {
        "avg_amount": round(mean, 2),
        "median_amount": round(median, 2),
        "mad_amount": round(mad, 2),
        "std_amount": round(std, 2),
        "max_usual_amount": round(mean + 3 * std, 2),
        "ewma_amount": round(
            float(amounts.ewm(alpha=0.25, adjust=False).mean().iloc[-1]), 2
        ),
        "txn_count": int(len(df)),
        "unique_recipients": unique_recipients,
        "recipient_diversity": round(unique_recipients / max(len(df), 1), 4),
        "last_activity_at": df["timestamp"].max().to_pydatetime() if len(df) else None,
    }
