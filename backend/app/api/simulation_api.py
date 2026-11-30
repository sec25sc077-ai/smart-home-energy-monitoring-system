from __future__ import annotations

import asyncio
import random

from fastapi import APIRouter, Depends

from app.database.db import SessionLocal
from app.models import User
from app.schemas.schemas import ScenarioRequest
from app.security.security import audit, require_role
from app.services.realtime import manager
from app.services.seed import seed_database
from app.services.simulation import PACKS, engine

router = APIRouter(prefix="/api/simulation", tags=["simulation"])


@router.get("/status")
def status(user: User = Depends(require_role("analyst"))):
    return engine.status()


@router.post("/start")
async def start(
    payload: ScenarioRequest | None = None,
    user: User = Depends(require_role("analyst")),
):
    pack = payload.scenario_pack if payload else "mixed"
    status = await engine.start(pack)
    _audit(user.email, "simulation_start", "simulation", detail=pack)
    return status


@router.post("/stop")
async def stop(user: User = Depends(require_role("analyst"))):
    status = await engine.stop()
    _audit(user.email, "simulation_stop", "simulation")
    return status


@router.post("/pause")
async def pause(user: User = Depends(require_role("analyst"))):
    status = engine.pause()
    await manager.broadcast("simulation", status)
    return status


@router.post("/resume")
async def resume(user: User = Depends(require_role("analyst"))):
    status = engine.resume()
    await manager.broadcast("simulation", status)
    return status


@router.post("/scenario")
async def run_scenario(
    payload: ScenarioRequest,
    user: User = Depends(require_role("analyst")),
):
    scenario = payload.scenario or engine._pick_scenario()
    result = await asyncio.to_thread(engine.run_scenario, scenario)
    await manager.broadcast("transactions", result)
    _audit(user.email, "run_scenario", "simulation", detail=result.get("scenario", ""))
    return result


@router.post("/reset")
async def reset(
    n_accounts: int = 160,
    seed: int | None = None,
    user: User = Depends(require_role("senior_analyst")),
):
    await engine.stop()
    engine.reset_counters()
    chosen_seed = seed if seed is not None else random.randint(1, 99999)
    summary = await asyncio.to_thread(_reseed, chosen_seed, n_accounts)
    await manager.broadcast("dataset_reset", summary)
    _audit(user.email, "simulation_reset", "database", detail=f"seed={chosen_seed}")
    return summary


def _reseed(seed: int, n_accounts: int) -> dict:
    with SessionLocal() as db:
        summary = seed_database(db, seed=seed, n_accounts=n_accounts, force=True)
        summary["seed"] = seed
        return summary


def _audit(actor: str, action: str, entity: str, detail: str = "") -> None:
    with SessionLocal() as db:
        audit(db, actor, action, entity, detail=detail)
