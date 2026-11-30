"""Training dataset assembly for the ML models.

Labels come from the scenario that generated each transaction (ground truth),
never from the feature rules. Scenarios B/C/D/E/F are suspicious; A, G and H are
normal (G and H exist specifically to stress false-positive control).

To limit rule-memorisation, evaluation uses a *different, more adversarial
dataset seed* than training (different amount multipliers, timings and account
mix). This is disclosed on the Model Performance page and in the README.
"""
from __future__ import annotations

import pandas as pd

from app.ml.features import build_features
from app.services.synthetic import generate_dataset


def _frame(dataset) -> tuple[pd.DataFrame, pd.DataFrame]:
    accounts = pd.DataFrame(
        [
            {
                "id": a.id,
                "verified_income": a.verified_income,
                "available_funds": a.available_funds,
                "savings": a.savings,
                "country": a.country,
            }
            for a in dataset.accounts
        ]
    ).set_index("id")
    txs = pd.DataFrame(
        [
            {
                "id": t.id,
                "sender_id": t.sender_id,
                "receiver_id": t.receiver_id,
                "amount": t.amount,
                "timestamp": t.timestamp,
                "sender_country": t.sender_country,
                "receiver_country": t.receiver_country,
                "scenario": t.scenario,
                "label": t.label,
                "group": t.group,
            }
            for t in dataset.transactions
        ]
    )
    return accounts, txs


def build_labelled_frame(
    seed: int = 7,
    n_accounts: int = 150,
    base_tx_per_account: int = 14,
    history_days: int = 40,
) -> pd.DataFrame:
    dataset = generate_dataset(
        seed=seed,
        n_accounts=n_accounts,
        base_tx_per_account=base_tx_per_account,
        history_days=history_days,
    )
    accounts, txs = _frame(dataset)
    features = build_features(txs, accounts)
    features["label"] = features["label"].astype(int)
    return features


def train_validation_test_frames(
    train_seed: int = 7,
    holdout_seed: int = 91,
    n_accounts: int = 150,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Grouped, leak-resistant split.

    The training corpus is split by sender account group. Evaluation is a second
    independently generated corpus with a different seed and account count.
    """
    from sklearn.model_selection import GroupShuffleSplit

    train_frame = build_labelled_frame(seed=train_seed, n_accounts=n_accounts)
    splitter = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=11)
    fit_idx, val_idx = next(splitter.split(train_frame, groups=train_frame["group"]))
    fit_frame = train_frame.iloc[fit_idx].reset_index(drop=True)
    val_frame = train_frame.iloc[val_idx].reset_index(drop=True)

    test_frame = build_labelled_frame(
        seed=holdout_seed, n_accounts=max(80, n_accounts - 25), base_tx_per_account=12
    )
    return fit_frame, val_frame, test_frame
