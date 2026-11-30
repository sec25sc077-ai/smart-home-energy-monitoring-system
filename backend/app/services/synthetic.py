"""Synthetic financial dataset generator.

Every simulation scenario creates *real transaction rows* that flow through the
same feature engineering, ML models, graph analysis and risk engine as any
manually submitted transaction. Scenario codes are ground truth only — they are
never used as model features.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import numpy as np

COUNTRIES: list[tuple[str, str, str]] = [
    ("United States", "USD", "New York"),
    ("United Kingdom", "GBP", "London"),
    ("Germany", "EUR", "Frankfurt"),
    ("Switzerland", "CHF", "Zurich"),
    ("Singapore", "SGD", "Singapore"),
    ("United Arab Emirates", "AED", "Dubai"),
    ("Hong Kong", "HKD", "Hong Kong"),
    ("Nigeria", "NGN", "Lagos"),
    ("Brazil", "BRL", "Sao Paulo"),
    ("India", "INR", "Mumbai"),
    ("Australia", "AUD", "Sydney"),
    ("Canada", "CAD", "Toronto"),
    ("Netherlands", "EUR", "Amsterdam"),
    ("Kenya", "KES", "Nairobi"),
    ("Japan", "JPY", "Tokyo"),
]

FIRST_NAMES = [
    "Amara", "Lukas", "Priya", "Diego", "Mei", "Noah", "Sofia", "Omar", "Elena",
    "Kwame", "Hana", "Ravi", "Isabel", "Tariq", "Freya", "Mateo", "Nadia",
    "Jonas", "Aisha", "Victor", "Leila", "Sven", "Chloe", "Ibrahim", "Yuki",
    "Anika", "Samuel", "Lucia", "Dmitri", "Zara",
]
LAST_NAMES = [
    "Okafor", "Weber", "Sharma", "Alvarez", "Chen", "Lindqvist", "Rossi",
    "Haddad", "Petrova", "Mensah", "Sato", "Iyer", "Duarte", "Rahman",
    "Nilsen", "Silva", "Khan", "Berg", "Bello", "Moreau", "Kaplan", "Yilmaz",
    "Nakamura", "Osei", "Ferreira", "Novak", "Hughes", "Tanaka", "Dlamini",
]
HOLDING_COMPANIES = [
    "Northbridge Holdings", "Helios Trade Partners", "Meridian Commodities",
    "Atlas Consulting Group", "Silverline Ventures", "Crestpoint Logistics",
    "Kestrel Capital", "Blue Harbour Imports", "Zenith Advisory",
]
SOURCE_OF_FUNDS = [
    "declared salary", "business revenue", "property sale", "investment returns",
    "family savings", "consulting fees", "inheritance", "crypto trading gains",
]
SUSPICIOUS_SCENARIOS = {"B", "C", "D", "E", "F"}
SCENARIO_LABELS = {
    "A": "Normal activity",
    "B": "Unusual high-value transfer",
    "C": "Transaction splitting",
    "D": "Rapid fund movement",
    "E": "Multi-hop transfers",
    "F": "Circular transactions",
    "G": "Cross-border activity",
    "H": "Legitimate high-value activity",
}


@dataclass
class SyntheticAccount:
    id: str
    holder_name: str
    account_type: str
    country: str
    currency: str
    city: str
    opened_at: datetime
    kyc_status: str
    verified_income: float
    available_funds: float
    savings: float
    source_of_funds: str
    status: str = "active"


@dataclass
class SyntheticTransaction:
    id: str
    sender_id: str
    receiver_id: str
    amount: float
    currency: str
    sender_country: str
    receiver_country: str
    timestamp: datetime
    tx_type: str
    channel: str
    scenario: str
    notes: str = ""
    label: int = 0
    group: str = ""


@dataclass
class SyntheticDataset:
    accounts: list[SyntheticAccount]
    transactions: list[SyntheticTransaction]
    scenario_counts: dict[str, int] = field(default_factory=dict)


class SyntheticGenerator:
    """Deterministic generator (same seed => same dataset)."""

    def __init__(self, seed: int = 42, end_time: datetime | None = None, history_days: int = 45):
        self.rng = random.Random(seed)
        self.np_rng = np.random.default_rng(seed)
        self.end_time = end_time or datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
        self.start_time = self.end_time - timedelta(days=history_days)
        self.history_days = history_days
        self.age = history_days * 24 * 3600
        self.accounts: list[SyntheticAccount] = []
        self.transactions: list[SyntheticTransaction] = []
        self.counter = 0
        self.recipient_map: dict[str, set[str]] = {}

    # ------------------------------------------------------------------ #
    def _ts(self, days_ago_max: float) -> datetime:
        offset = self.rng.uniform(0, days_ago_max * 24 * 3600)
        return self.end_time - timedelta(seconds=offset)

    def _account(self, idx: int, *, business: bool = False) -> SyntheticAccount:
        country, currency, city = self.rng.choice(COUNTRIES)
        name = (
            f"{self.rng.choice(HOLDING_COMPANIES)} {idx}"
            if business
            else f"{self.rng.choice(FIRST_NAMES)} {self.rng.choice(LAST_NAMES)}"
        )
        income = float(self.np_rng.lognormal(mean=11.0, sigma=0.65))
        income = round(min(max(income, 24_000), 900_000), 2)
        return SyntheticAccount(
            id=f"ACC{1000 + idx}",
            holder_name=name,
            account_type="business" if business else "personal",
            country=country,
            currency=currency,
            city=city,
            opened_at=self.end_time - timedelta(days=self.rng.randint(120, 2600)),
            kyc_status=self.rng.choices(
                ["verified", "pending", "unverified"], weights=[88, 8, 4]
            )[0],
            verified_income=income,
            available_funds=round(income * self.rng.uniform(0.15, 1.8), 2),
            savings=round(income * self.rng.uniform(0.1, 2.5), 2),
            source_of_funds=self.rng.choice(SOURCE_OF_FUNDS),
        )

    def _tx(
        self,
        sender: SyntheticAccount,
        receiver: SyntheticAccount,
        amount: float,
        ts: datetime,
        scenario: str,
        *,
        tx_type: str | None = None,
        notes: str = "",
        label: int | None = None,
        group: str,
    ) -> SyntheticTransaction:
        self.counter += 1
        tx = SyntheticTransaction(
            id=f"TX{self.counter:07d}",
            sender_id=sender.id,
            receiver_id=receiver.id,
            amount=round(max(amount, 1.0), 2),
            currency=sender.currency,
            sender_country=sender.country,
            receiver_country=receiver.country,
            timestamp=ts,
            tx_type=tx_type or self.rng.choice(["transfer", "wire", "card"]),
            channel=self.rng.choice(["online", "mobile", "branch", "api"]),
            scenario=scenario,
            notes=notes,
            label=label if label is not None else int(scenario in SUSPICIOUS_SCENARIOS),
            group=group,
        )
        self.transactions.append(tx)
        return tx

    def _pick_recipient(self, sender: SyntheticAccount, exclude: set[str], prefer_known: bool = True) -> SyntheticAccount:
        known = list(self.recipient_map.get(sender.id, set()))
        pool = [a for a in self.accounts if a.id != sender.id and a.id not in exclude]
        if prefer_known and known and self.rng.random() < 0.75:
            candidates = [a for a in pool if a.id in known] or pool
            return self.rng.choice(candidates)
        return self.rng.choice(pool) if pool else self.rng.choice(self.accounts)

    # ------------------------------------------------------------------ #
    def build(self, n_accounts: int = 180, base_tx_per_account: int = 16) -> SyntheticDataset:
        self.accounts = [self._account(i, business=self.rng.random() < 0.22) for i in range(n_accounts)]
        by_id = {a.id: a for a in self.accounts}

        # --- Scenario A: normal recurring behaviour -------------------- #
        for account in self.accounts:
            n_tx = self.rng.randint(max(4, base_tx_per_account - 6), base_tx_per_account + 8)
            known: set[str] = set()
            for _ in range(n_tx):
                receiver = self._pick_recipient(account, known, prefer_known=False)
                known.add(receiver.id)
                self.recipient_map.setdefault(account.id, set()).add(receiver.id)
                baseline = account.verified_income / 12
                amount = baseline * self.rng.uniform(0.04, 0.55)
                self._tx(account, receiver, amount, self._ts(self.history_days),
                         "A", group=account.id)

        # --- Scenario G: legitimate cross-border activity -------------- #
        for account in self.rng.sample(self.accounts, max(6, n_accounts // 8)):
            foreign = [a for a in self.accounts if a.country != account.country]
            for _ in range(self.rng.randint(2, 5)):
                if not foreign:
                    break
                receiver = self.rng.choice(foreign)
                amount = account.verified_income / 12 * self.rng.uniform(0.1, 0.6)
                self._tx(account, receiver, amount, self._ts(self.history_days),
                         "G", notes="cross-border remittance", group=account.id)

        # --- Scenario H: legitimate high-value with resources ---------- #
        for account in self.rng.sample(self.accounts, max(5, n_accounts // 10)):
            account.verified_income = round(account.verified_income * self.rng.uniform(3, 6), 2)
            account.available_funds = round(account.available_funds * self.rng.uniform(4, 9), 2)
            account.savings = round(account.savings * self.rng.uniform(3, 7), 2)
            account.source_of_funds = self.rng.choice(["property sale", "business revenue", "investment returns"])
            receiver = self._pick_recipient(account, set(), prefer_known=True)
            amount = account.verified_income / 12 * self.rng.uniform(1.2, 2.5)
            ts = self._ts(10)
            self._tx(account, receiver, amount, ts, "H",
                     tx_type="wire", notes="documented property settlement", group=account.id)

        # --- Scenario B: unusual high value ---------------------------- #
        for account in self.rng.sample(self.accounts, max(5, n_accounts // 9)):
            receiver = self._pick_recipient(account, set(), prefer_known=False)
            base = account.verified_income / 12
            for k in range(self.rng.randint(2, 3)):
                self._tx(
                    account, receiver, base * self.rng.uniform(6, 16),
                    self._ts(6) - timedelta(minutes=k * 90), "B",
                    tx_type="wire", notes="amount far above historical baseline",
                    group=account.id,
                )

        # --- Scenario C: transaction splitting ------------------------- #
        for account in self.rng.sample(self.accounts, max(6, n_accounts // 8)):
            mules = self.rng.sample(self.accounts, self.rng.randint(5, 9))
            total = account.verified_income / 12 * self.rng.uniform(8, 18)
            start = self._ts(8)
            self._tx(mules[0], account, total, start - timedelta(hours=2), "C",
                     tx_type="wire", notes="inbound funding followed by dispersal", group=account.id)
            parts = self.rng.randint(5, len(mules))
            for k, mule in enumerate(mules[:parts]):
                self._tx(
                    account, mule, total / parts * self.rng.uniform(0.92, 1.08),
                    start + timedelta(minutes=self.rng.randint(6, 14) * k), "C",
                    notes="similar-value split transfer", group=account.id,
                )

        # --- Scenario D: rapid fund movement --------------------------- #
        for account in self.rng.sample(self.accounts, max(6, n_accounts // 8)):
            source = self._pick_recipient(account, set(), prefer_known=False)
            amount = account.verified_income / 12 * self.rng.uniform(6, 14)
            start = self._ts(8)
            self._tx(source, account, amount, start, "D",
                     tx_type="wire", notes="large inbound transfer", group=account.id)
            receivers = self.rng.sample(self.accounts, self.rng.randint(2, 3))
            for k, receiver in enumerate(receivers):
                self._tx(
                    account, receiver, amount / len(receivers) * self.rng.uniform(0.94, 1.02),
                    start + timedelta(minutes=self.rng.randint(4, 18) * (k + 1)), "D",
                    notes="rapid onward transfer", group=account.id,
                )

        # --- Scenario E: multi-hop chains ------------------------------ #
        for _ in range(max(5, n_accounts // 12)):
            chain = self.rng.sample(self.accounts, 4)
            amount = chain[0].verified_income / 12 * self.rng.uniform(9, 20)
            start = self._ts(9)
            for hop in range(len(chain) - 1):
                self._tx(
                    chain[hop], chain[hop + 1], amount * (0.92 ** hop),
                    start + timedelta(minutes=self.rng.randint(8, 26) * hop), "E",
                    notes=f"intermediary hop {hop + 1}", group=chain[0].id,
                )

        # --- Scenario F: circular flows -------------------------------- #
        for _ in range(max(4, n_accounts // 16)):
            loop = self.rng.sample(self.accounts, 4)
            amount = loop[0].verified_income / 12 * self.rng.uniform(5, 11)
            start = self._ts(10)
            ring = loop + [loop[0]]
            for hop in range(len(ring) - 1):
                self._tx(
                    ring[hop], ring[hop + 1], amount * self.rng.uniform(0.96, 1.02),
                    start + timedelta(minutes=self.rng.randint(25, 70) * hop), "F",
                    tx_type="wire", notes="circular return path", group=loop[0].id,
                )

        self.transactions.sort(key=lambda t: t.timestamp)
        counts: dict[str, int] = {}
        for tx in self.transactions:
            counts[tx.scenario] = counts.get(tx.scenario, 0) + 1
        return SyntheticDataset(self.accounts, self.transactions, counts)


def generate_dataset(
    seed: int = 42,
    n_accounts: int = 180,
    base_tx_per_account: int = 16,
    history_days: int = 45,
    end_time: datetime | None = None,
) -> SyntheticDataset:
    return SyntheticGenerator(seed, end_time=end_time, history_days=history_days).build(
        n_accounts=n_accounts, base_tx_per_account=base_tx_per_account
    )
