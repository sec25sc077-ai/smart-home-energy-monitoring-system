"""Simulation Mode control APIs (host only). All simulated data is DEMO DATA."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.security import audit, client_ip, require_host
from app.database.db import get_db
from app.models import User
from app.schemas.schemas import (
    SimulationControl,
    SimulationDisconnect,
    SimulationOccupancy,
    SimulationPowerSpike,
    SimulationResidentMove,
    SimulationWastage,
)
from app.services import simulation

router = APIRouter(prefix="/simulation", tags=["simulation"])


def _hid(payload: SimulationControl | None) -> int | None:
    return payload.household_id if payload else None


@router.get("/status")
def get_status(household_id: int | None = None, host: User = Depends(require_host), db: Session = Depends(get_db)):
    return simulation.simulation_status(db, household_id)


@router.post("/start")
def start(payload: SimulationControl | None = None, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.start_simulation(db, _hid(payload))
    audit(db, host.email, "simulation_started", "household", result["household_id"], user=host, ip=client_ip(request))
    return {"message": "Simulation started. New readings are DEMO DATA (source=simulation).", **result}


@router.post("/pause")
def pause(payload: SimulationControl | None = None, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.pause_simulation(db, _hid(payload))
    audit(db, host.email, "simulation_paused", "household", result["household_id"], user=host, ip=client_ip(request))
    return {"message": "Simulation paused.", **result}


@router.post("/reset")
def reset(payload: SimulationControl | None = None, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.reset_simulation(db, _hid(payload))
    audit(db, host.email, "simulation_reset", "household", result["household_id"], f"reseeded={result.get('reseeded')}", user=host, ip=client_ip(request))
    return {"message": "Simulation data reset and DEMO baseline history regenerated. Start the simulation to resume live ticks.", **result}


@router.post("/occupancy")
def set_occupancy(payload: SimulationOccupancy, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.set_occupancy(db, payload.room_id, payload.occupied, payload.household_id)
    audit(db, host.email, "simulation_occupancy_set", "room", payload.room_id, f"occupied={payload.occupied}", user=host, ip=client_ip(request))
    return {"message": f"Room marked as {result['occupancy_status']}.", **result}


@router.post("/resident-move")
def resident_move(payload: SimulationResidentMove, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.move_resident(db, payload.resident_id, payload.room_id, payload.household_id)
    audit(db, host.email, "simulation_resident_moved", "resident", payload.resident_id, f"room_id={payload.room_id}", user=host, ip=client_ip(request))
    return {"message": f"{result['resident_name']} moved to {result['room_name'] or 'outside the home'}.", **result}


@router.post("/power-spike")
def power_spike(payload: SimulationPowerSpike, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.power_spike(db, payload.room_id, payload.watts, payload.duration_seconds, payload.household_id)
    audit(db, host.email, "simulation_power_spike", "room", payload.room_id, f"watts={payload.watts} duration={payload.duration_seconds}s", user=host, ip=client_ip(request))
    return {"message": f"Power spike of {payload.watts:.0f} W scheduled in {result['room_name']}.", **result}


@router.post("/disconnect")
def disconnect(payload: SimulationDisconnect, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.disconnect_sensor(db, payload.device_id, payload.offline, payload.household_id)
    audit(db, host.email, "simulation_device_disconnect" if payload.offline else "simulation_device_reconnect", "device", payload.device_id, f"offline={payload.offline}", user=host, ip=client_ip(request))
    return {"message": f"Device {result['device_id']} is now {result['status']}.", **result}


@router.post("/trigger-wastage")
def trigger_wastage(payload: SimulationWastage, request: Request = None, host: User = Depends(require_host), db: Session = Depends(get_db)):  # type: ignore[assignment]
    result = simulation.trigger_wastage(db, payload.room_id, payload.power_w, payload.household_id)
    audit(db, host.email, "simulation_wastage_triggered", "room", payload.room_id, f"event={result['event_id']} power={payload.power_w}", user=host, ip=client_ip(request))
    return {"message": "Sample wastage event created (DEMO DATA).", **result}
