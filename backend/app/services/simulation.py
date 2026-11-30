"""Synthetic transaction simulation engine.

Each tick produces real database rows via the scenario generators, runs them
through the ML + graph risk pipeline and broadcasts the result to every
connected dashboard.
"""
from __future__ import annotations

import asyncio
import logging
import random
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func

from app.database.db import SessionLocal
from app.models import Account, FinancialProfile, Recipient, Transaction
from app.security.security import transaction_hash
from app.services.analysis import analyse_transactions, update_profile
from app.services.realtime import manager
from app.services.settings_service import get_simulation_interval

logger = logging.getLogger("trustnet.simulation")

SCENARIOS = {
    "A": "Normal activity",
    "B": "Unusual high-value transfer",
    "C": "Transaction splitting",
    "D": "Rapid fund movement",
    "E": "Multi-hop transfers",
    "F": "Circular transactions",
    "G": "Cross-border activity",
    "H": "Legitimate high-value activity",
}

PACKS = {
    "mixed": [("A", 4), ("G", 1), ("H", 1), ("B", 1), ("C", 1), ("D", 1), ("E", 1), ("F", 1)],
    "normal": [("A", 6), ("G", 2), ("H", 1)],
    "suspicious": [("B", 2), ("C", 2), ("D", 2), ("E", 2), ("F", 2)],
    "cross_border": [("G", 4), ("F", 1), ("A", 1)],
}


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class SimulationEngine:
    def __init__(self) -> None:
        self.task: asyncio.Task | None = None
        self.running = False
        self.paused = False
        self.pack = "mixed"
        self.generated = 0
        self.started_at: datetime | None = None
        self.last_transaction_id: str | None = None
        self.active_scenario: str | None = None
        self.interval_seconds = 2.5
        self.rng = random.Random()

    # ------------------------------------------------------------------ #
    def status(self) -> dict:
        return {
            "running": self.running,
            "paused": self.paused,
            "scenario_pack": self.pack,
            "generated": self.generated,
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "interval_seconds": self.interval_seconds,
            "last_transaction_id": self.last_transaction_id,
            "active_scenario": self.active_scenario,
        }

    async def start(self, pack: str = "mixed") -> dict:
        if self.running:
            self.paused = False
            await manager.broadcast("simulation", self.status())
            return self.status()
        with SessionLocal() as db:
            self.interval_seconds = get_simulation_interval(db)
        self.pack = pack if pack in PACKS else "mixed"
        self.running = True
        self.paused = False
        self.generated = 0
        self.started_at = _now()
        self.task = asyncio.create_task(self._loop())
        logger.info("Simulation started (pack=%s)", self.pack)
        await manager.broadcast("simulation", self.status())
        return self.status()

    async def stop(self) -> dict:
        self.running = False
        self.paused = False
        if self.task is not None:
            self.task.cancel()
            self.task = None
        logger.info("Simulation stopped")
        await manager.broadcast("simulation", self.status())
        return self.status()

    def pause(self) -> dict:
        self.paused = True
        return self.status()

    def resume(self) -> dict:
        self.paused = False
        return self.status()

    def set_pack(self, pack: str) -> dict:
        if pack in PACKS:
            self.pack = pack
        return self.status()

    def reset_counters(self) -> None:
        self.generated = 0
        self.last_transaction_id = None
        self.active_scenario = None

    # ------------------------------------------------------------------ #
    async def _loop(self) -> None:
        try:
            while self.running:
                with SessionLocal() as db:
                    self.interval_seconds = get_simulation_interval(db)
                await asyncio.sleep(self.interval_seconds)
                if not self.running:
                    break
                if self.paused:
                    continue
                try:
                    await self.tick()
                except Exception as exc:  # keep the loop alive, surface the error
                    logger.exception("Simulation tick failed: %s", exc)
                    await manager.broadcast("error", {"message": str(exc)})
        except asyncio.CancelledError:  # pragma: no cover - cooperative shutdown
            logger.info("Simulation task cancelled")
            raise

    def _pick_scenario(self) -> str:
        weighted = PACKS.get(self.pack, PACKS["mixed"])
        population = [code for code, weight in weighted for _ in range(weight)]
        return self.rng.choice(population)

    async def tick(self) -> dict:
        scenario = self._pick_scenario()
        result = await asyncio.to_thread(self.run_scenario, scenario)
        await manager.broadcast("transactions", result)
        return result

    # ------------------------------------------------------------------ #
    def run_scenario(self, scenario: str) -> dict[str, Any]:
        """Generate a scenario burst, persist it and score it immediately."""
        scenario = scenario if scenario in SCENARIOS else "A"
        with SessionLocal() as db:
            account_count = db.query(func.count(Account.id)).scalar() or 0
            if account_count < 8:
                raise RuntimeError("Simulation requires a seeded dataset")
            accounts: list[Account] = db.query(Account).all()
            now = _now()
            drafts = self._draft(scenario, accounts, now)
            created: list[Transaction] = []
            for draft in drafts:
                sender = next((a for a in accounts if a.id == draft["sender_id"]), None)
                receiver = next((a for a in accounts if a.id == draft["receiver_id"]), None)
                if sender is None or receiver is None:
                    continue
                payload = {
                    "sender_id": sender.id,
                    "receiver_id": receiver.id,
                    "amount": round(draft["amount"], 2),
                    "currency": sender.currency,
                    "timestamp": draft["timestamp"],
                }
                tx = Transaction(
                    id=f"TXL{secrets.token_hex(6).upper()}",
                    sender_id=sender.id,
                    receiver_id=receiver.id,
                    amount=payload["amount"],
                    currency=sender.currency,
                    sender_country=sender.country,
                    receiver_country=receiver.country,
                    timestamp=draft["timestamp"],
                    tx_type=draft.get("tx_type", "transfer"),
                    channel=draft.get("channel", "online"),
                    status="completed",
                    is_cross_border=sender.country != receiver.country,
                    scenario=scenario,
                    integrity_hash=transaction_hash(payload),
                    notes=draft.get("notes", ""),
                )
                db.add(tx)
                created.append(tx)
            db.commit()

            assessments = []
            try:
                scored = analyse_transactions(db, created)
                for tx, assessment in zip(created, scored):
                    assessments.append(
                        {
                            "transaction_id": tx.id,
                            "sender_id": tx.sender_id,
                            "receiver_id": tx.receiver_id,
                            "amount": tx.amount,
                            "currency": tx.currency,
                            "timestamp": tx.timestamp.isoformat(),
                            "risk_score": assessment["overall"],
                            "category": assessment["category"],
                            "reasons": assessment["reasons"][:4],
                            "model_outputs": assessment["model_outputs"],
                        }
                    )
                for sender_id in {tx.sender_id for tx in created}:
                    update_profile(db, sender_id)
            except Exception as exc:
                logger.exception("Scoring failed for scenario burst: %s", exc)

            self.generated += len(created)
            if created:
                self.last_transaction_id = created[-1].id
            self.active_scenario = scenario

            payload = {
                "scenario": scenario,
                "scenario_label": SCENARIOS[scenario],
                "transactions": assessments,
                "generated": self.generated,
                "status": self.status(),
            }

        return payload

    # ------------------------------------------------------------------ #
    def _draft(self, scenario: str, accounts: list[Account], now: datetime) -> list[dict]:
        rng = self.rng
        def monthly(account: Account) -> float:
            return max(account.verified_income / 12.0, 100.0)

        def pick(exclude: set[str] | None = None) -> Account:
            exclude = exclude or set()
            candidates = [a for a in accounts if a.id not in exclude]
            return rng.choice(candidates)

        sender = pick()
        drafts: list[dict] = []

        if scenario == "A":
            receiver = pick({sender.id})
            drafts.append(
                {
                    "sender_id": sender.id,
                    "receiver_id": receiver.id,
                    "amount": monthly(sender) * rng.uniform(0.04, 0.5),
                    "timestamp": now,
                    "notes": "routine transfer to an established recipient",
                }
            )
        elif scenario == "B":
            receiver = pick({sender.id})
            for step in range(rng.randint(2, 3)):
                drafts.append(
                    {
                        "sender_id": sender.id,
                        "receiver_id": receiver.id,
                        "amount": monthly(sender) * rng.uniform(6, 15),
                        "timestamp": now - timedelta(minutes=step * 3),
                        "tx_type": "wire",
                        "notes": "amount far above historical baseline",
                    }
                )
        elif scenario == "C":
            total = monthly(sender) * rng.uniform(8, 16)
            pool = rng.sample([a for a in accounts if a.id != sender.id], min(7, len(accounts) - 1))
            funder = pick({sender.id})
            drafts.append(
                {
                    "sender_id": funder.id,
                    "receiver_id": sender.id,
                    "amount": total,
                    "timestamp": now - timedelta(minutes=20),
                    "tx_type": "wire",
                    "notes": "inbound funding before split",
                }
            )
            for index, receiver in enumerate(pool):
                drafts.append(
                    {
                        "sender_id": sender.id,
                        "receiver_id": receiver.id,
                        "amount": total / len(pool) * rng.uniform(0.94, 1.06),
                        "timestamp": now - timedelta(minutes=max(18 - index * 2, 0)),
                        "notes": "similar-value split transfer",
                    }
                )
        elif scenario == "D":
            amount = monthly(sender) * rng.uniform(6, 13)
            funder = pick({sender.id})
            drafts.append(
                {
                    "sender_id": funder.id,
                    "receiver_id": sender.id,
                    "amount": amount,
                    "timestamp": now - timedelta(minutes=12),
                    "tx_type": "wire",
                    "notes": "large inbound transfer",
                }
            )
            receivers = rng.sample([a for a in accounts if a.id != sender.id], min(3, len(accounts) - 1))
            for index, receiver in enumerate(receivers):
                drafts.append(
                    {
                        "sender_id": sender.id,
                        "receiver_id": receiver.id,
                        "amount": amount / len(receivers) * rng.uniform(0.93, 1.0),
                        "timestamp": now - timedelta(minutes=max(10 - index * 2, 0)),
                        "notes": "rapid onward transfer",
                    }
                )
        elif scenario == "E":
            chain = rng.sample(accounts, min(4, len(accounts)))
            amount = monthly(chain[0]) * rng.uniform(8, 18)
            for hop in range(len(chain) - 1):
                drafts.append(
                    {
                        "sender_id": chain[hop].id,
                        "receiver_id": chain[hop + 1].id,
                        "amount": amount * (0.93 ** hop),
                        "timestamp": now - timedelta(minutes=15 - hop * 3),
                        "tx_type": "wire",
                        "notes": f"intermediary hop {hop + 1}",
                    }
                )
        elif scenario == "F":
            ring = rng.sample(accounts, min(4, len(accounts)))
            amount = monthly(ring[0]) * rng.uniform(5, 12)
            closed = ring + [ring[0]]
            for hop in range(len(closed) - 1):
                drafts.append(
                    {
                        "sender_id": closed[hop].id,
                        "receiver_id": closed[hop + 1].id,
                        "amount": amount * rng.uniform(0.97, 1.01),
                        "timestamp": now - timedelta(minutes=20 - hop * 4),
                        "tx_type": "wire",
                        "notes": "circular return path",
                    }
                )
        elif scenario == "G":
            foreign = [a for a in accounts if a.country != sender.country] or accounts
            receiver = rng.choice(foreign)
            drafts.append(
                {
                    "sender_id": sender.id,
                    "receiver_id": receiver.id,
                    "amount": monthly(sender) * rng.uniform(0.2, 1.1),
                    "timestamp": now,
                    "tx_type": "wire",
                    "notes": "cross-border remittance",
                }
            )
        elif scenario == "H":
            wealthy = sorted(accounts, key=lambda a: a.verified_income, reverse=True)[: max(4, len(accounts) // 10)]
            sender = rng.choice(wealthy)
            receiver = pick({sender.id})
            drafts.append(
                {
                    "sender_id": sender.id,
                    "receiver_id": receiver.id,
                    "amount": monthly(sender) * rng.uniform(1.0, 2.2),
                    "timestamp": now,
                    "tx_type": "wire",
                    "notes": "documented high-value settlement within available resources",
                }
            )
        return drafts


engine = SimulationEngine()
