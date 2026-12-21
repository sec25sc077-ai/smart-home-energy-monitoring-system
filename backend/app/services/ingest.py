"""Common IoT ingestion pipeline used by REST, MQTT and the simulator.

Steps: validate -> de-duplicate -> store reading -> update device health ->
correlate occupancy & BLE -> attribute energy -> run wastage detection -> publish.

Attribution rules
-----------------
* If exactly one resident is identified (BLE, within presence TTL) in the room,
  the reading's energy is attributed to that resident as `individual`.
* If several residents are identified in the same room, the energy is split
  equally and each share is marked `shared`.
* If nobody is identified, the energy stays `unassigned` (no attribution row).
  Energy in shared or unknown situations is never assigned to one resident.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    BLEDetectionEvent,
    DeviceConfiguration,
    ESP32Device,
    EnergyAttribution,
    EnergyReading,
    EnergySensor,
    Household,
    HouseholdSettings,
    Notification,
    OccupancyEvent,
    Resident,
    Room,
    Wearable,
    utcnow,
)
from app.services import occupancy, realtime, wastage
from app.services.notifications import create_notification

logger = logging.getLogger("smarthome.ingest")

MAX_READING_AGE = timedelta(days=7)
MAX_FUTURE_SKEW = timedelta(minutes=5)


def normalize_ts(ts: datetime | None) -> datetime:
    if ts is None:
        return utcnow()
    if ts.tzinfo is not None:
        ts = ts.astimezone(timezone.utc).replace(tzinfo=None)
    now = utcnow()
    if ts > now + MAX_FUTURE_SKEW:
        raise HTTPException(status_code=422, detail="Timestamp is in the future. Check the device clock.")
    if ts < now - MAX_READING_AGE:
        raise HTTPException(status_code=422, detail="Timestamp is older than 7 days and cannot be accepted.")
    return ts


def _source(value: str | None) -> str:
    return "simulation" if (value or "").lower() == "simulation" else "hardware"


def _household_settings(db: Session, household_id: int) -> HouseholdSettings:
    hs = db.query(HouseholdSettings).filter(HouseholdSettings.household_id == household_id).first()
    if hs is None:
        hs = HouseholdSettings(household_id=household_id, tariff_rate=settings.default_tariff, monthly_budget=settings.default_monthly_budget)
        db.add(hs)
        db.commit()
        db.refresh(hs)
    return hs


def _get_device(db: Session, device_id: str) -> ESP32Device | None:
    return db.query(ESP32Device).filter(ESP32Device.device_id == device_id).first()


# --------------------------------------------------------------------------- #
# Energy readings
# --------------------------------------------------------------------------- #
def ingest_energy_reading(db: Session, payload: Any, *, source_override: str | None = None) -> dict[str, Any]:
    device_id = (getattr(payload, "device_id", "") or "").strip()
    device = _get_device(db, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Unknown device '{device_id}'. Register it in the host portal first.")
    if not device.is_active:
        raise HTTPException(status_code=403, detail="Device is deactivated")

    source = _source(source_override or getattr(payload, "source", None))
    if source == "hardware" and device.status == "offline" and device.last_seen_at is not None:
        raise HTTPException(status_code=409, detail="Device is marked offline. Send a device-status 'online' message first.")

    household = db.get(Household, device.household_id)
    if household is None or not household.is_active:
        raise HTTPException(status_code=403, detail="Household is not active")
    hs = _household_settings(db, household.id)

    payload_household = getattr(payload, "household_id", None)
    if payload_household is not None and int(payload_household) != household.id:
        raise HTTPException(status_code=422, detail="household_id does not match the device registration")

    room: Room | None = None
    payload_room = getattr(payload, "room_id", None)
    if device.room_id is not None:
        room = db.get(Room, device.room_id)
        if payload_room is not None and int(payload_room) != device.room_id:
            raise HTTPException(status_code=422, detail="room_id does not match the device registration")
    elif payload_room is not None:
        room = db.get(Room, int(payload_room))
        if room is None or room.household_id != household.id:
            raise HTTPException(status_code=422, detail="Room does not belong to this household")
    # Main-meter devices have no room (room stays None).

    sensor_id = (getattr(payload, "sensor_id", "") or "").strip()
    sensor: EnergySensor | None = None
    if sensor_id:
        sensor = db.query(EnergySensor).filter(EnergySensor.sensor_id == sensor_id).first()
        if sensor is None:
            raise HTTPException(status_code=404, detail=f"Unknown sensor '{sensor_id}'")
        if sensor.esp32_device_id != device.id:
            raise HTTPException(status_code=422, detail="Sensor is not attached to this device")
        if sensor.room_id != (room.id if room else None) and payload_room is None and sensor.room_id is not None:
            room = db.get(Room, sensor.room_id)
    else:
        sensor_type = "main_meter" if room is None else "pzem004t"
        sensor = (
            db.query(EnergySensor)
            .filter(EnergySensor.esp32_device_id == device.id, EnergySensor.sensor_type == sensor_type)
            .first()
        )
        sensor_id = sensor.sensor_id if sensor else ""

    ts = normalize_ts(getattr(payload, "ts", None))

    # Duplicate check (same device + sensor + timestamp).
    duplicate = (
        db.query(EnergyReading.id)
        .filter(
            EnergyReading.device_id == device_id,
            EnergyReading.sensor_id == sensor_id,
            EnergyReading.ts == ts,
        )
        .first()
    )
    if duplicate is not None:
        return {"status": "duplicate", "reading_id": duplicate[0], "message": "Duplicate reading ignored"}

    voltage = float(getattr(payload, "voltage", 230.0) or 0.0)
    current = float(getattr(payload, "current", 0.0) or 0.0)
    power = float(getattr(payload, "power", 0.0) or 0.0)
    energy_kwh = float(getattr(payload, "energy_kwh", 0.0) or 0.0)
    if voltage == 0 and current == 0 and power == 0 and energy_kwh == 0:
        raise HTTPException(status_code=422, detail="All sensor values are zero. Check the sensor wiring.")

    # When a sensor reports only power, derive interval energy from the time
    # since the previous reading of the same room (bounded for safety).
    if energy_kwh <= 0 and power > 0:
        previous = (
            db.query(EnergyReading.ts)
            .filter(
                EnergyReading.household_id == household.id,
                EnergyReading.room_id == (room.id if room else None),
                EnergyReading.ts < ts,
            )
            .order_by(EnergyReading.ts.desc())
            .first()
        )
        if previous is not None and previous[0] is not None:
            dt_seconds = (ts - previous[0]).total_seconds()
        else:
            dt_seconds = 60.0
        dt_seconds = min(max(dt_seconds, 1.0), 600.0)
        energy_kwh = power * dt_seconds / 3_600_000.0

    reading = EnergyReading(
        household_id=household.id,
        room_id=room.id if room else None,
        device_ref=device.id,
        sensor_ref=sensor.id if sensor else None,
        device_id=device_id,
        sensor_id=sensor_id,
        ts=ts,
        voltage=round(voltage, 2),
        current_a=round(current, 3),
        power_w=round(power, 2),
        energy_kwh=round(energy_kwh, 6),
        total_kwh=float(payload.total_kwh) if getattr(payload, "total_kwh", None) is not None else None,
        frequency=float(payload.frequency) if getattr(payload, "frequency", None) is not None else None,
        power_factor=float(payload.power_factor) if getattr(payload, "power_factor", None) is not None else None,
        source=source,
        is_demo=source == "simulation",
    )
    db.add(reading)

    device.status = "online"
    device.last_seen_at = ts
    if room is None:
        device.last_sync_at = ts
        if source == "hardware":
            household.last_sync_at = ts
    if sensor is not None:
        sensor.status = "online"
        sensor.last_reading_at = ts
    db.flush()

    # ---- Occupancy / BLE correlation and attribution ----
    occupancy.refresh_household_occupancy(db, household.id, hs, commit=False)
    attribution_info: dict[str, Any] = {"type": "unassigned", "residents": []}
    if room is not None:
        identified = occupancy.room_residents(db, household.id, room.id, hs)
        attribution_info["residents"] = [p["resident_id"] for p in identified]
        if identified:
            share = reading.energy_kwh / len(identified)
            kind = "individual" if len(identified) == 1 else "shared"
            for item in identified:
                db.add(
                    EnergyAttribution(
                        reading_id=reading.id,
                        household_id=household.id,
                        resident_id=item["resident_id"],
                        room_id=room.id,
                        ts=ts,
                        energy_kwh=round(share, 6),
                        share_ratio=round(1.0 / len(identified), 4),
                        attribution_type=kind,
                    )
                )
            attribution_info["type"] = kind

    db.commit()
    db.refresh(reading)

    result: dict[str, Any] = {
        "status": "stored",
        "reading_id": reading.id,
        "household_id": household.id,
        "room_id": room.id if room else None,
        "ts": reading.ts.isoformat(),
        "power_w": reading.power_w,
        "energy_kwh": reading.energy_kwh,
        "source": source,
        "is_demo": reading.is_demo,
        "attribution": attribution_info,
    }

    realtime.publish(
        "energy_reading",
        household.id,
        {
            "reading_id": reading.id,
            "room_id": room.id if room else None,
            "device_id": device.device_id,
            "power_w": reading.power_w,
            "energy_kwh": reading.energy_kwh,
            "voltage": reading.voltage,
            "current_a": reading.current_a,
            "ts": reading.ts.isoformat(),
            "source": source,
            "is_demo": reading.is_demo,
        },
    )

    # ---- Wastage detection (room-level readings only) ----
    if room is not None:
        try:
            result["detection"] = wastage.evaluate_reading(db, reading, room, hs)
        except Exception:  # noqa: BLE001 - detection must not lose the stored reading
            logger.exception("Wastage evaluation failed for room %s", room.id)
            db.rollback()
            result["detection"] = {"error": "detection_failed"}
        # High instantaneous load alert (independent of occupancy).
        if reading.power_w >= hs.high_power_threshold_w:
            create_notification(
                db,
                household_id=household.id,
                room_id=room.id,
                alert_type="high_consumption",
                severity="medium",
                title=f"High power draw in {room.name}",
                message=f"{room.name} is drawing {reading.power_w:.0f} W, above the configured high-power threshold of {hs.high_power_threshold_w:.0f} W.",
                suggested_action="Check which appliances are running. If several high-power devices are on together, stagger their use.",
                is_demo=reading.is_demo,
                dedupe_hours=0.5,
            )
    return result


# --------------------------------------------------------------------------- #
# Occupancy
# --------------------------------------------------------------------------- #
def ingest_occupancy_event(db: Session, payload: Any, *, source_override: str | None = None) -> dict[str, Any]:
    room = db.get(Room, int(getattr(payload, "room_id", 0) or 0))
    if room is None:
        raise HTTPException(status_code=404, detail="Unknown room")
    household = db.get(Household, room.household_id)
    if household is None or not household.is_active:
        raise HTTPException(status_code=403, detail="Household is not active")
    hs = _household_settings(db, household.id)
    ts = normalize_ts(getattr(payload, "ts", None))
    source = _source(source_override or getattr(payload, "source", None))
    device_id = (getattr(payload, "device_id", "") or "").strip()
    sensor_id = (getattr(payload, "sensor_id", "") or "").strip()
    if device_id:
        device = _get_device(db, device_id)
        if device is None or device.household_id != household.id:
            raise HTTPException(status_code=404, detail="Unknown device for this household")
        device.status = "online"
        device.last_seen_at = ts

    state = payload.state
    event = OccupancyEvent(
        household_id=household.id,
        room_id=room.id,
        device_id=device_id,
        sensor_id=sensor_id,
        state=state,
        ts=ts,
        source=source,
        is_demo=source == "simulation",
    )
    db.add(event)
    occupancy.apply_occupancy_state(room, state, ts, hs)
    presence = occupancy.ble_presence(db, household.id, hs.ble_presence_ttl_seconds)
    ble_ts = max((p["last_detected_at"] for p in presence.values() if p["room_id"] == room.id), default=None)
    occupancy.refresh_room_occupancy(db, room, hs, ble_ts, now=utcnow())
    db.commit()
    db.refresh(room)

    result = {
        "status": "stored",
        "room_id": room.id,
        "occupancy_status": room.occupancy_status,
        "state": state,
        "ts": ts.isoformat(),
        "source": source,
    }
    realtime.publish("occupancy", household.id, result)
    return result


# --------------------------------------------------------------------------- #
# BLE wearable detection
# --------------------------------------------------------------------------- #
def ingest_ble_event(db: Session, payload: Any, *, source_override: str | None = None) -> dict[str, Any]:
    room = db.get(Room, int(getattr(payload, "room_id", 0) or 0))
    if room is None:
        raise HTTPException(status_code=404, detail="Unknown room")
    household = db.get(Household, room.household_id)
    if household is None or not household.is_active:
        raise HTTPException(status_code=403, detail="Household is not active")
    hs = _household_settings(db, household.id)
    ts = normalize_ts(getattr(payload, "ts", None))
    source = _source(source_override or getattr(payload, "source", None))
    wearable_id = (payload.wearable_id or "").strip().upper()
    receiver = (getattr(payload, "receiver_device_id", "") or "").strip()

    wearable = db.query(Wearable).filter(Wearable.wearable_id == wearable_id).first()
    resident: Resident | None = None
    if wearable is not None and wearable.household_id == household.id:
        resident = db.query(Resident).filter(Resident.id == wearable.resident_id, Resident.is_active.is_(True)).first()
    if wearable is not None and resident is None:
        wearable = None  # wearable is not active/known in this household -> unidentified

    event = BLEDetectionEvent(
        household_id=household.id,
        room_id=room.id,
        wearable_id=wearable_id,
        resident_id=resident.id if resident else None,
        receiver_device_id=receiver,
        rssi=int(payload.rssi),
        ts=ts,
        source=source,
        is_demo=source == "simulation",
    )
    db.add(event)
    if wearable is not None:
        wearable.last_detected_at = ts
        wearable.last_room_id = room.id
    # A wearable sighting is presence evidence: keep the room occupied.
    occupancy.apply_occupancy_state(room, "occupied", ts, hs)
    occupancy.refresh_room_occupancy(db, room, hs, now=utcnow())
    db.commit()

    result = {
        "status": "stored",
        "room_id": room.id,
        "room_name": room.name,
        "wearable_id": wearable_id,
        "resident_id": resident.id if resident else None,
        "resident_name": resident.full_name if resident else None,
        "identified": resident is not None,
        "rssi": event.rssi,
        "ts": ts.isoformat(),
        "source": source,
    }
    realtime.publish("ble", household.id, result)
    return result


# --------------------------------------------------------------------------- #
# Device status
# --------------------------------------------------------------------------- #
def ingest_device_status(db: Session, payload: Any, *, source_override: str | None = None) -> dict[str, Any]:
    device = _get_device(db, (payload.device_id or "").strip())
    if device is None:
        raise HTTPException(status_code=404, detail=f"Unknown device '{payload.device_id}'")
    ts = normalize_ts(getattr(payload, "ts", None))
    source = _source(source_override or getattr(payload, "source", None))
    device.status = payload.status
    device.last_seen_at = ts
    if payload.ip_address:
        device.ip_address = payload.ip_address[:64]
    if payload.firmware_version:
        device.firmware_version = payload.firmware_version[:32]
    if payload.status == "online":
        device.last_sync_at = ts

    sensor_status = "online" if payload.status == "online" else ("error" if payload.status == "error" else "offline")
    for sensor in db.query(EnergySensor).filter(EnergySensor.esp32_device_id == device.id).all():
        sensor.status = sensor_status
    db.commit()

    if payload.status == "offline":
        create_notification(
            db,
            household_id=device.household_id,
            room_id=device.room_id,
            alert_type="device_offline",
            severity="high",
            title=f"Device offline: {device.name}",
            message=f"The ESP32 device {device.device_id} ({device.name}) stopped reporting at {ts.strftime('%H:%M UTC')}.",
            suggested_action="Check the device power supply, Wi-Fi connection and MQTT broker. Readings will resume automatically when it reconnects.",
            is_demo=source == "simulation",
            dedupe_hours=1.0,
        )

    result = {"status": "stored", "device_id": device.device_id, "device_status": device.status, "ts": ts.isoformat(), "source": source}
    realtime.publish("device_status", device.household_id, result)
    return result


# --------------------------------------------------------------------------- #
# Missing readings / silent device watchdog
# --------------------------------------------------------------------------- #
MISSING_READING_SECONDS = 180


def check_missing_readings(db: Session) -> int:
    """Flag online devices that stopped sending expected energy readings."""
    now = utcnow()
    cutoff = now - timedelta(seconds=MISSING_READING_SECONDS)
    flagged = 0
    devices = db.query(ESP32Device).filter(ESP32Device.is_active.is_(True)).all()
    for device in devices:
        household = db.get(Household, device.household_id)
        if household is None or not household.is_active or household.simulation_status != "running":
            # Only flag households whose gateway is expected to be live.
            if household is None or household.simulation_status != "running":
                continue
        energy_sensors = (
            db.query(EnergySensor)
            .filter(
                EnergySensor.esp32_device_id == device.id,
                EnergySensor.is_active.is_(True),
                EnergySensor.sensor_type.in_(["pzem004t", "main_meter"]),
            )
            .all()
        )
        if not energy_sensors:
            continue
        stale = all(
            s.last_reading_at is None or s.last_reading_at < cutoff for s in energy_sensors
        )
        if device.status == "offline":
            continue
        if stale:
            flagged += 1
            for s in energy_sensors:
                s.status = "stale"
            create_notification(
                db,
                household_id=household.id,
                room_id=device.room_id,
                alert_type="missing_readings",
                severity="medium",
                title=f"Missing energy readings: {device.name}",
                message=f"No energy reading has arrived from {device.device_id} ({device.name}) for more than {MISSING_READING_SECONDS // 60} minutes.",
                suggested_action="Check sensor wiring and gateway connectivity. The edge gateway buffers readings while offline and syncs them on reconnect.",
                dedupe_hours=1.0,
            )
            if device.last_seen_at is not None and device.last_seen_at < now - timedelta(minutes=10):
                device.status = "offline"
                for s in energy_sensors:
                    s.status = "offline"
                create_notification(
                    db,
                    household_id=household.id,
                    room_id=device.room_id,
                    alert_type="device_offline",
                    severity="high",
                    title=f"ESP32 offline: {device.name}",
                    message=f"Device {device.device_id} ({device.name}) has not been seen for more than 10 minutes.",
                    suggested_action="Check device power and network. Last buffered readings will upload after reconnection.",
                    dedupe_hours=1.0,
                )
    db.commit()
    return flagged


def ensure_device_config(db: Session, device: ESP32Device) -> DeviceConfiguration:
    config = db.query(DeviceConfiguration).filter(DeviceConfiguration.esp32_device_id == device.id).first()
    if config is None:
        config = DeviceConfiguration(
            esp32_device_id=device.id,
            config_json={
                "report_interval_seconds": 10,
                "calibration_factor": 1.0,
                "buffer_limit": 2000,
                "mqtt_topic_prefix": settings.mqtt_topic_prefix,
            },
            updated_by="system",
        )
        db.add(config)
        db.commit()
        db.refresh(config)
    return config
