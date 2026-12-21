"""Simulation Mode: a labelled DEMO DATA generator that exercises the full pipeline.

Every simulated reading/event is stored with source='simulation' and is_demo=True.
The same ingestion service is used by REST, MQTT and the simulator, so real
ESP32 hardware can replace the simulator without changing the frontend.
"""
from __future__ import annotations

import asyncio
import logging
import math
import random
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.config import settings
from app.database.db import SessionLocal
from app.ml.forecast import forecast_household
from app.models import (
    BLEDetectionEvent,
    ESP32Device,
    EnergyAttribution,
    EnergyPrediction,
    EnergyReading,
    EnergySensor,
    Household,
    HouseholdSettings,
    Notification,
    OccupancyEvent,
    Recommendation,
    Resident,
    Room,
    WastageEvent,
    Wearable,
    utcnow,
)
from app.services import ingest, occupancy, realtime, recommendations, wastage
from app.services.profiles import forgotten_load_w, occupied_load, standing_load

logger = logging.getLogger("smarthome.simulation")

READING_EVERY_TICKS = 4
_runtime: dict[int, dict[str, Any]] = {}
_loop_task: asyncio.Task | None = None


def _initial_positions(rooms: list[Room], residents: list[Resident]) -> dict[int, int | None]:
    study = next((r for r in rooms if r.room_type == "study"), None)
    bedroom = next((r for r in rooms if r.room_type == "bedroom"), None)
    living = next((r for r in rooms if r.room_type == "living"), rooms[0] if rooms else None)
    first = study or living
    second = bedroom or living
    positions: dict[int, int | None] = {}
    for index, resident in enumerate(residents):
        if index == 0:
            positions[resident.id] = first.id if first else None
        elif index == 1:
            positions[resident.id] = second.id if second else None
        else:
            positions[resident.id] = living.id if living and index % 2 == 0 else None
    return positions


def _runtime_for(db: Session, household: Household, rooms: list[Room], residents: list[Resident]) -> dict[str, Any]:
    rt = _runtime.get(household.id)
    if rt is None:
        rng = random.Random(9000 + household.id * 31)
        positions: dict[int, int | None] = {}
        presence = occupancy.ble_presence(db, household.id)
        valid_rooms = {r.id for r in rooms}
        for resident in residents:
            spot = presence.get(resident.id)
            if spot is not None and spot["room_id"] in valid_rooms:
                positions[resident.id] = spot["room_id"]
        defaults = _initial_positions(rooms, residents)
        for resident in residents:
            positions.setdefault(resident.id, defaults.get(resident.id))
        rt = {
            "rng": rng,
            "positions": positions,
            "spikes": {},       # room_id -> [watts, until_datetime]
            "forgotten": {},    # room_id -> [watts, until_datetime]
            "room_state": {},   # room_id -> last emitted occupancy state
        }
        _runtime[household.id] = rt
    return rt


def runtime_state(household_id: int) -> dict[str, Any] | None:
    return _runtime.get(household_id)


def clear_runtime(household_id: int | None = None) -> None:
    if household_id is None:
        _runtime.clear()
    else:
        _runtime.pop(household_id, None)


def _hs(household: Household) -> HouseholdSettings:
    hs = household.settings
    if hs is None:
        raise HTTPException(status_code=500, detail="Household settings missing")
    return hs


def _emit_occupancy(db: Session, room: Room, state: str, device: ESP32Device | None, ts, hs: HouseholdSettings) -> None:
    payload = SimpleNamespace(
        room_id=room.id,
        device_id=device.device_id if device else "",
        sensor_id=f"PIR-{room.id}",
        state=state,
        ts=ts,
        source="simulation",
    )
    try:
        ingest.ingest_occupancy_event(db, payload, source_override="simulation")
    except Exception:  # noqa: BLE001
        logger.exception("Simulated occupancy event failed for room %s", room.id)
        db.rollback()
    rt = _runtime.get(room.household_id)
    if rt is not None:
        rt["room_state"][room.id] = "occupied" if state in ("occupied", "motion") else state


def _emit_ble(db: Session, room: Room, resident: Resident, wearable: Wearable | None, device: ESP32Device | None, rng: random.Random, ts, hs: HouseholdSettings) -> None:
    if wearable is None:
        return
    payload = SimpleNamespace(
        room_id=room.id,
        wearable_id=wearable.wearable_id,
        receiver_device_id=device.device_id if device else "",
        rssi=rng.randint(-74, -50),
        ts=ts,
        source="simulation",
    )
    try:
        ingest.ingest_ble_event(db, payload, source_override="simulation")
    except Exception:  # noqa: BLE001
        logger.exception("Simulated BLE event failed")
        db.rollback()


def simulate_tick(db: Session, household: Household) -> dict[str, Any]:
    hs = _hs(household)
    tariff = float(hs.tariff_rate)
    rooms = db.query(Room).filter(Room.household_id == household.id, Room.is_active.is_(True)).order_by(Room.id).all()
    if not rooms:
        return {}
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    wearables = {w.resident_id: w for w in db.query(Wearable).filter(Wearable.household_id == household.id).all()}
    devices = {d.room_id: d for d in db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.room_id.isnot(None)).all()}
    sensors: dict[int, dict[str, EnergySensor]] = {}
    for s in db.query(EnergySensor).filter(EnergySensor.household_id == household.id, EnergySensor.room_id.isnot(None)).all():
        sensors.setdefault(s.room_id, {})[s.sensor_type] = s
    main_device = db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.device_type == "main_meter").first()
    main_sensor = (
        db.query(EnergySensor).filter(EnergySensor.esp32_device_id == main_device.id, EnergySensor.sensor_type == "main_meter").first()
        if main_device
        else None
    )

    rt = _runtime_for(db, household, rooms, residents)
    rng: random.Random = rt["rng"]
    tick = int(household.simulation_tick or 0) + 1
    household.simulation_tick = tick
    now = utcnow()
    household.simulation_last_tick_at = now
    room_ids = [r.id for r in rooms]

    # ---- Move residents occasionally so occupancy changes naturally ----
    for resident in residents:
        current = rt["positions"].get(resident.id)
        if current is not None and current not in room_ids:
            current = None
            rt["positions"][resident.id] = None
        if tick > 3 and rng.random() < 0.006:
            if current is not None and rng.random() < 0.2:
                rt["positions"][resident.id] = None
            else:
                options = [rid for rid in room_ids if rid != current]
                if options:
                    rt["positions"][resident.id] = rng.choice(options)

    occupants_by_room: dict[int, list[Resident]] = {rid: [] for rid in room_ids}
    for resident in residents:
        spot = rt["positions"].get(resident.id)
        if spot in occupants_by_room:
            occupants_by_room[spot].append(resident)

    # ---- Occupancy state changes + periodic PIR motion / BLE sightings ----
    for room in rooms:
        device = devices.get(room.id)
        occupants = occupants_by_room.get(room.id, [])
        desired = "occupied" if occupants else "unoccupied"
        previous = rt["room_state"].get(room.id)
        if previous != desired:
            _emit_occupancy(db, room, desired, device, now, hs)
        elif desired == "occupied" and tick % 12 == 0:
            _emit_occupancy(db, room, "motion", device, now, hs)
    if tick % 3 == 0:
        for resident in residents:
            spot = rt["positions"].get(resident.id)
            if spot is None:
                continue
            room = next((r for r in rooms if r.id == spot), None)
            if room is not None:
                _emit_ble(db, room, resident, wearables.get(resident.id), devices.get(room.id), rng, now, hs)

    # ---- Power for every room (simulated every tick; persisted periodically) ----
    persist = tick % READING_EVERY_TICKS == 0
    interval_hours = (settings.sim_tick_seconds * READING_EVERY_TICKS) / 3600.0
    hour = now.hour
    room_payloads: list[dict[str, Any]] = []
    total_room_power = 0.0
    hour_factor = 1.0 + 0.15 * math.sin((hour - 8) / 24.0 * 2 * math.pi)

    for room in rooms:
        device = devices.get(room.id)
        connected = bool(device and device.is_active and device.status == "online")
        occupants = occupants_by_room.get(room.id, [])
        occupied = bool(occupants)
        if occupied:
            rt["forgotten"].pop(room.id, None)
            power = occupied_load(room.room_type, hour, rng)
        else:
            power = standing_load(room.room_type, rng)
            active = rt["forgotten"].get(room.id)
            if active is not None and now >= active[1]:
                rt["forgotten"].pop(room.id, None)
                active = None
            if active is None and device is not None and rng.random() < 0.02:
                watts = forgotten_load_w(room.room_type, rng)
                rt["forgotten"][room.id] = [watts, now + timedelta(seconds=rng.randint(70, 150))]
                active = rt["forgotten"][room.id]
            if active is not None:
                power += active[0]
        spike = rt["spikes"].get(room.id)
        if spike is not None:
            if now < spike[1]:
                power = max(power, spike[0])
            else:
                rt["spikes"].pop(room.id, None)
        power = round(max(power * (hour_factor if occupied else 1.0), 2.0), 2)
        energy_kwh = round(power * interval_hours, 6) if persist else 0.0
        if connected:
            total_room_power += power
        room_payloads.append(
            {
                "room_id": room.id,
                "room_name": room.name,
                "power_w": power if connected else None,
                "connected": connected,
                "occupancy_status": "occupied" if occupied else "unoccupied",
                "energy_kwh": energy_kwh,
                "sensor_id": sensors.get(room.id, {}).get("pzem004t").sensor_id if sensors.get(room.id, {}).get("pzem004t") else "",
                "device": device,
                "occupants": [r.full_name for r in occupants],
            }
        )

    # ---- Device heartbeat (online simulated devices) ----
    for room in rooms:
        device = devices.get(room.id)
        if device is not None and device.is_active and device.status == "online":
            device.last_seen_at = now

    # ---- Persist readings through the common ingestion pipeline ----
    if persist:
        for item in room_payloads:
            device: ESP32Device | None = item["device"]
            if not item["connected"] or device is None or item["power_w"] is None:
                continue
            voltage = round(230.0 + rng.uniform(-5, 5), 1)
            payload = SimpleNamespace(
                device_id=device.device_id,
                sensor_id=item["sensor_id"],
                room_id=item["room_id"],
                household_id=household.id,
                ts=now,
                voltage=voltage,
                current=round(item["power_w"] / voltage, 3),
                power=item["power_w"],
                energy_kwh=item["energy_kwh"],
                total_kwh=None,
                frequency=round(50.0 + rng.uniform(-0.1, 0.1), 2),
                power_factor=round(min(max(0.88 + rng.uniform(-0.06, 0.08), 0.6), 1.0), 2),
                source="simulation",
            )
            try:
                ingest.ingest_energy_reading(db, payload, source_override="simulation")
            except HTTPException:
                db.rollback()
            except Exception:  # noqa: BLE001
                logger.exception("Simulated reading failed for room %s", item["room_id"])
                db.rollback()
        if main_device is not None and main_device.is_active and main_device.status == "online":
            main_power = round(total_room_power * 1.07 + 25.0 + rng.uniform(-8, 8), 2)
            payload = SimpleNamespace(
                device_id=main_device.device_id,
                sensor_id=main_sensor.sensor_id if main_sensor else "",
                room_id=None,
                household_id=household.id,
                ts=now,
                voltage=round(231.0 + rng.uniform(-4, 4), 1),
                current=round(main_power / 231.0, 3),
                power=main_power,
                energy_kwh=round(main_power * interval_hours / 1000.0, 6),
                total_kwh=None,
                frequency=50.0,
                power_factor=0.95,
                source="simulation",
            )
            try:
                ingest.ingest_energy_reading(db, payload, source_override="simulation")
            except HTTPException:
                db.rollback()
            except Exception:  # noqa: BLE001
                logger.exception("Simulated main meter reading failed")
                db.rollback()

    occupancy.refresh_household_occupancy(db, household.id, hs, commit=True)

    # ---- Periodic maintenance: watchdog, forecast, recommendations, budget alert ----
    if tick % 5 == 0:
        try:
            ingest.check_missing_readings(db)
        except Exception:  # noqa: BLE001
            logger.exception("Missing-reading check failed")
            db.rollback()
    budget_notice: dict[str, Any] | None = None
    if tick % 90 == 0:
        try:
            forecast = forecast_household(db, household)
            recommendations.generate_recommendations(db, household.id, is_demo=True)
            predicted_cost = float(forecast.get("predicted_monthly_cost") or 0.0)
            if hs.monthly_budget > 0 and predicted_cost > hs.monthly_budget:
                notice = recommendations.create_notification(
                    db,
                    household_id=household.id,
                    alert_type="budget_exceeded",
                    severity="high",
                    title="Predicted monthly bill above your budget",
                    message=(
                        f"The next 30 days are forecast to cost about {predicted_cost:.0f} {hs.currency}, "
                        f"above your monthly budget of {hs.monthly_budget:.0f} {hs.currency}."
                    ),
                    suggested_action="Review the recommendations page and shift high-energy tasks to lower-load hours.",
                    is_demo=True,
                    dedupe_hours=24.0,
                )
                if notice is not None:
                    budget_notice = {"id": notice.id, "title": notice.title}
        except Exception:  # noqa: BLE001
            logger.exception("Periodic simulation maintenance failed")
            db.rollback()

    db.commit()
    summary = {
        "household_id": household.id,
        "tick": tick,
        "ts": now.isoformat(),
        "persisted": persist,
        "main_power_w": round(total_room_power * 1.07 + 25.0, 1) if main_device and main_device.status == "online" else None,
        "total_room_power_w": round(total_room_power, 1),
        "rooms": room_payloads_min(room_payloads),
        "simulation_status": household.simulation_status,
        "is_demo": True,
    }
    realtime.publish("sim_tick", household.id, summary)
    return summary


def room_payloads_min(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "room_id": i["room_id"],
            "room_name": i["room_name"],
            "power_w": i["power_w"],
            "connected": i["connected"],
            "occupancy_status": i["occupancy_status"],
            "occupants": i["occupants"],
        }
        for i in items
    ]


def run_simulation_cycle() -> None:
    db = SessionLocal()
    try:
        households = (
            db.query(Household)
            .filter(Household.is_active.is_(True), Household.simulation_status == "running")
            .all()
        )
        for household in households:
            try:
                simulate_tick(db, household)
            except Exception:  # noqa: BLE001
                logger.exception("Simulation tick failed for household %s", household.id)
                db.rollback()
    except Exception:  # noqa: BLE001
        logger.exception("Simulation cycle failed")
    finally:
        db.close()


async def simulation_loop() -> None:
    """Background loop; started with the FastAPI lifespan."""
    logger.info("Simulation loop started (tick=%.1fs)", settings.sim_tick_seconds)
    while True:
        try:
            await asyncio.sleep(max(settings.sim_tick_seconds, 1.0))
            await asyncio.to_thread(run_simulation_cycle)
        except asyncio.CancelledError:
            logger.info("Simulation loop stopped")
            break
        except Exception:  # noqa: BLE001
            logger.exception("Simulation loop error (continuing)")
            await asyncio.sleep(2.0)


# --------------------------------------------------------------------------- #
# Host / simulation controls
# --------------------------------------------------------------------------- #
def _target_household(db: Session, household_id: int | None) -> Household:
    if household_id is not None:
        household = db.get(Household, household_id)
        if household is None:
            raise HTTPException(status_code=404, detail="Household not found")
        return household
    demo = db.query(Household).filter(Household.name == "Demo Smart Home").first()
    if demo is not None:
        return demo
    first = db.query(Household).order_by(Household.id.asc()).first()
    if first is None:
        raise HTTPException(status_code=404, detail="No households exist yet")
    return first


def start_simulation(db: Session, household_id: int | None) -> dict[str, Any]:
    household = _target_household(db, household_id)
    household.simulation_status = "running"
    db.commit()
    realtime.publish("simulation", household.id, {"status": "running", "household_id": household.id})
    return {"household_id": household.id, "status": "running"}


def pause_simulation(db: Session, household_id: int | None) -> dict[str, Any]:
    household = _target_household(db, household_id)
    household.simulation_status = "paused"
    db.commit()
    realtime.publish("simulation", household.id, {"status": "paused", "household_id": household.id})
    return {"household_id": household.id, "status": "paused"}


def reset_simulation(db: Session, household_id: int | None) -> dict[str, Any]:
    from app.services.seed import seed_household_history

    household = _target_household(db, household_id)
    rooms = db.query(Room).filter(Room.household_id == household.id).all()
    room_ids = [r.id for r in rooms]
    for model in (EnergyAttribution, EnergyReading, OccupancyEvent, BLEDetectionEvent, WastageEvent, Notification, Recommendation, EnergyPrediction):
        db.query(model).filter(model.household_id == household.id).delete(synchronize_session=False)
    for room in rooms:
        room.last_motion_at = None
        room.occupancy_status = "unknown"
        room.occupancy_changed_at = None
    household.simulation_tick = 0
    household.simulation_last_tick_at = None
    household.simulation_status = "stopped"
    db.commit()
    clear_runtime(household.id)
    wastage.reset_runtime_state(room_ids)
    seed_stats = seed_household_history(db, household, days=30, is_demo=True)
    try:
        forecast_household(db, household)
        recommendations.generate_recommendations(db, household.id, is_demo=True)
    except Exception:  # noqa: BLE001
        logger.exception("Forecast after reset failed")
        db.rollback()
    realtime.publish("simulation", household.id, {"status": "stopped", "household_id": household.id, "reset": True})
    return {"household_id": household.id, "status": "stopped", "reseeded": seed_stats}


def _room_in_household(db: Session, room_id: int, household_id: int | None) -> tuple[Room, Household]:
    room = db.get(Room, room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="Room not found")
    household = db.get(Household, room.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    if household_id is not None and household.id != household_id:
        raise HTTPException(status_code=422, detail="Room does not belong to the selected household")
    return room, household


def set_occupancy(db: Session, room_id: int, occupied: bool, household_id: int | None = None) -> dict[str, Any]:
    room, household = _room_in_household(db, room_id, household_id)
    hs = _hs(household)
    rooms = db.query(Room).filter(Room.household_id == household.id, Room.is_active.is_(True)).order_by(Room.id).all()
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    wearables = {w.resident_id: w for w in db.query(Wearable).filter(Wearable.household_id == household.id).all()}
    rt = _runtime_for(db, household, rooms, residents)
    rng: random.Random = rt["rng"]
    device = db.query(ESP32Device).filter(ESP32Device.room_id == room.id).first()
    now = utcnow()

    if not occupied:
        # Move everyone out of this room (the first resident goes to the living room).
        living = next((r for r in rooms if r.room_type == "living" and r.id != room.id), None)
        moved_first = False
        for resident_id, spot in list(rt["positions"].items()):
            if spot == room.id:
                rt["positions"][resident_id] = living.id if (living and not moved_first) else None
                moved_first = True
        _emit_occupancy(db, room, "unoccupied", device, now, hs)
    else:
        residents_in_room = [r for r in residents if rt["positions"].get(r.id) == room.id]
        if not residents_in_room and residents:
            resident = residents[0]
            rt["positions"][resident.id] = room.id
            residents_in_room = [resident]
        _emit_occupancy(db, room, "occupied", device, now, hs)
        for resident in residents_in_room:
            _emit_ble(db, room, resident, wearables.get(resident.id), device, rng, now, hs)

    occupancy.refresh_household_occupancy(db, household.id, hs, commit=True)
    db.refresh(room)
    result = {
        "household_id": household.id,
        "room_id": room.id,
        "occupancy_status": room.occupancy_status,
        "positions": {str(k): v for k, v in rt["positions"].items()},
    }
    realtime.publish("occupancy", household.id, {"room_id": room.id, "occupancy_status": room.occupancy_status, "simulation_control": True})
    return result


def move_resident(db: Session, resident_id: int, room_id: int | None, household_id: int | None = None) -> dict[str, Any]:
    resident = db.get(Resident, resident_id)
    if resident is None:
        raise HTTPException(status_code=404, detail="Resident not found")
    household = db.get(Household, resident.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    if household_id is not None and household.id != household_id:
        raise HTTPException(status_code=422, detail="Resident does not belong to the selected household")
    hs = _hs(household)
    rooms = db.query(Room).filter(Room.household_id == household.id, Room.is_active.is_(True)).order_by(Room.id).all()
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    rt = _runtime_for(db, household, rooms, residents)
    rng: random.Random = rt["rng"]
    now = utcnow()
    old_room_id = rt["positions"].get(resident.id)
    target: Room | None = None
    if room_id is not None:
        target = db.get(Room, room_id)
        if target is None or target.household_id != household.id:
            raise HTTPException(status_code=422, detail="Room does not belong to the resident's household")
    rt["positions"][resident.id] = target.id if target else None
    wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first()

    if target is not None:
        device = db.query(ESP32Device).filter(ESP32Device.room_id == target.id).first()
        _emit_ble(db, target, resident, wearable, device, rng, now, hs)
        _emit_occupancy(db, target, "occupied", device, now, hs)
    if old_room_id is not None and old_room_id != (target.id if target else None):
        still_there = any(spot == old_room_id for rid, spot in rt["positions"].items() if rid != resident.id)
        if not still_there:
            old_room = db.get(Room, old_room_id)
            if old_room is not None:
                old_device = db.query(ESP32Device).filter(ESP32Device.room_id == old_room.id).first()
                _emit_occupancy(db, old_room, "unoccupied", old_device, now, hs)
            # If the old room is not in the runtime state map (first move), make sure BLE history does not keep it occupied.
    occupancy.refresh_household_occupancy(db, household.id, hs, commit=True)
    result = {
        "household_id": household.id,
        "resident_id": resident.id,
        "resident_name": resident.full_name,
        "room_id": target.id if target else None,
        "room_name": target.name if target else None,
        "positions": {str(k): v for k, v in rt["positions"].items()},
    }
    realtime.publish("ble", household.id, {"simulation_control": True, **result})
    return result


def power_spike(db: Session, room_id: int, watts: float, duration_seconds: int = 60, household_id: int | None = None) -> dict[str, Any]:
    room, household = _room_in_household(db, room_id, household_id)
    rooms = db.query(Room).filter(Room.household_id == household.id).order_by(Room.id).all()
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    rt = _runtime_for(db, household, rooms, residents)
    until = utcnow() + timedelta(seconds=duration_seconds)
    rt["spikes"][room.id] = [float(watts), until]
    result = {"household_id": household.id, "room_id": room.id, "room_name": room.name, "watts": watts, "until": until.isoformat()}
    realtime.publish("simulation", household.id, {"action": "power_spike", **result})
    return result


def trigger_wastage(db: Session, room_id: int, power_w: float = 450.0, household_id: int | None = None) -> dict[str, Any]:
    room, household = _room_in_household(db, room_id, household_id)
    hs = _hs(household)
    # Make the room unoccupied first so the event is consistent.
    set_occupancy(db, room.id, False, household.id)
    rooms = db.query(Room).filter(Room.household_id == household.id).order_by(Room.id).all()
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    rt = _runtime_for(db, household, rooms, residents)
    rt["spikes"][room.id] = [float(power_w), utcnow() + timedelta(seconds=max(hs.wastage_duration_seconds, 60))]
    db.refresh(room)
    event = wastage.trigger_sample_wastage(db, room, hs, float(power_w), is_demo=True)
    result = {
        "household_id": household.id,
        "room_id": room.id,
        "event_id": event.id,
        "power_w": event.power_w,
        "severity": event.severity,
        "status": event.status,
        "detection_reason": event.detection_reason,
        "is_demo": True,
    }
    realtime.publish("wastage", household.id, result)
    return result


def disconnect_sensor(db: Session, device_id: str, offline: bool, household_id: int | None = None) -> dict[str, Any]:
    device = db.query(ESP32Device).filter(ESP32Device.device_id == device_id).first()
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    if household_id is not None and device.household_id != household_id:
        raise HTTPException(status_code=422, detail="Device does not belong to the selected household")
    payload = SimpleNamespace(device_id=device_id, status="offline" if offline else "online", ip_address=None, firmware_version=None, ts=utcnow())
    ingest.ingest_device_status(db, payload, source_override="simulation")
    db.refresh(device)
    return {"household_id": device.household_id, "device_id": device.device_id, "status": device.status, "name": device.name}


def simulation_status(db: Session, household_id: int | None = None) -> dict[str, Any]:
    household = _target_household(db, household_id)
    rooms = db.query(Room).filter(Room.household_id == household.id).order_by(Room.id).all()
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    rt = _runtime_for(db, household, rooms, residents)
    wearables = {w.resident_id: w.wearable_id for w in db.query(Wearable).filter(Wearable.household_id == household.id).all()}
    devices = db.query(ESP32Device).filter(ESP32Device.household_id == household.id).order_by(ESP32Device.id).all()
    return {
        "household_id": household.id,
        "household_name": household.name,
        "status": household.simulation_status,
        "tick": household.simulation_tick,
        "tick_seconds": settings.sim_tick_seconds,
        "reading_every_ticks": READING_EVERY_TICKS,
        "last_tick_at": household.simulation_last_tick_at.isoformat() if household.simulation_last_tick_at else None,
        "rooms": [{"id": r.id, "name": r.name, "room_type": r.room_type, "occupancy_status": r.occupancy_status} for r in rooms],
        "residents": [
            {
                "id": r.id,
                "full_name": r.full_name,
                "wearable_id": wearables.get(r.id),
                "room_id": rt["positions"].get(r.id),
                "room_name": next((x.name for x in rooms if x.id == rt["positions"].get(r.id)), None),
            }
            for r in residents
        ],
        "devices": [
            {"device_id": d.device_id, "name": d.name, "device_type": d.device_type, "status": d.status, "room_id": d.room_id}
            for d in devices
        ],
        "active_spikes": [{"room_id": rid, "watts": v[0], "until": v[1].isoformat()} for rid, v in rt["spikes"].items() if v[1] > utcnow()],
        "active_forgotten_loads": [{"room_id": rid, "watts": v[0], "until": v[1].isoformat()} for rid, v in rt["forgotten"].items() if v[1] > utcnow()],
        "note": "All simulated rows are stored with source='simulation' and is_demo=True (DEMO DATA).",
    }
