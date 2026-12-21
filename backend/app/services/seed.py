"""Startup bootstrap: roles, host owner, demo household and historical data."""
from __future__ import annotations

import logging
import random
import secrets
from datetime import timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.core.security import hash_password, role_id_for
from app.ml.anomaly import train_anomaly_model
from app.ml.forecast import forecast_household
from app.models import (
    BLEDetectionEvent,
    DeviceConfiguration,
    ESP32Device,
    EnergyAttribution,
    EnergyPrediction,
    EnergyReading,
    EnergySensor,
    Household,
    Notification,
    OccupancyEvent,
    Recommendation,
    Resident,
    Role,
    Room,
    User,
    WastageEvent,
    Wearable,
    utcnow,
)
from app.services import occupancy, recommendations, wastage
from app.services.profiles import occupied_load, residents_in_rooms_by_hour, standing_load
from app.services.provisioning import create_household_bundle, create_resident_profile

logger = logging.getLogger("smarthome.seed")

DEMO_HOUSEHOLD_NAME = "Demo Smart Home"


def ensure_roles_and_host(db: Session) -> None:
    role_id_for(db, "resident")
    role_id_for(db, "host")
    db.commit()

    if not settings.host_email:
        logger.warning("HOST_EMAIL is not set: host portal sign-in is disabled until a host is configured.")
        return

    host = db.query(User).filter(User.email == settings.host_email).first()
    if host is None:
        password = settings.host_password or secrets.token_urlsafe(14)
        host = User(
            email=settings.host_email,
            password_hash=hash_password(password),
            full_name=settings.host_name,
            mobile="",
            role_id=role_id_for(db, "host"),
            household_id=None,
            is_active=True,
            email_verified_at=utcnow(),
        )
        db.add(host)
        db.commit()
        if settings.host_password:
            logger.info("Host account bootstrapped for %s", settings.host_email)
        else:
            # Logged once, never stored in source. Set HOST_PASSWORD to choose your own.
            logger.warning("Generated one-time host password for %s: %s (set HOST_PASSWORD to control this)", settings.host_email, password)
    else:
        changed = False
        if host.role_id != role_id_for(db, "host"):
            host.role_id = role_id_for(db, "host")
            changed = True
        if host.email_verified_at is None:
            host.email_verified_at = utcnow()
            changed = True
        if not host.is_active:
            host.is_active = True
            changed = True
        if changed:
            db.commit()

    # Only the configured owner may hold the host role.
    host_role = role_id_for(db, "host")
    resident_role = role_id_for(db, "resident")
    for other in db.query(User).filter(User.role_id == host_role, User.email != settings.host_email).all():
        other.role_id = resident_role
        logger.warning("Demoted non-owner host account %s to resident", other.email)
    db.commit()


def _seed_history(db: Session, household: Household, days: int, is_demo: bool = True) -> dict[str, int]:
    """Generate hourly room-level + main-meter history with attribution and a
    few documented wastage events. Every row is flagged is_demo=True."""
    rng = random.Random(4200 + household.id * 17 + days)
    hs = household.settings
    tariff = hs.tariff_rate if hs else settings.default_tariff
    rooms = db.query(Room).filter(Room.household_id == household.id, Room.is_active.is_(True)).order_by(Room.id).all()
    if not rooms:
        return {"readings": 0, "attributions": 0}
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).order_by(Resident.id).all()
    resident_ids = [r.id for r in residents]

    devices_by_room = {d.room_id: d for d in db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.room_id.isnot(None)).all()}
    sensors_by_room: dict[int, dict[str, EnergySensor]] = {}
    for s in db.query(EnergySensor).filter(EnergySensor.household_id == household.id, EnergySensor.room_id.isnot(None)).all():
        sensors_by_room.setdefault(s.room_id, {})[s.sensor_type] = s
    main_device = db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.device_type == "main_meter").first()
    main_sensor = (
        db.query(EnergySensor).filter(EnergySensor.esp32_device_id == main_device.id, EnergySensor.sensor_type == "main_meter").first()
        if main_device
        else None
    )

    now = utcnow().replace(minute=0, second=0, microsecond=0)
    start = now - timedelta(hours=days * 24)
    # Planned wastage windows (historical): room_type, hours before now, duration h, watts
    planned = [
        ("study", 26 * 24 + 3, 2, 620.0),
        ("living", 9 * 24 + 4, 2, 410.0),
        ("kitchen", 3 * 24 + 5, 1, 1380.0),
    ]
    wastage_windows: list[dict] = []
    for room_type, hours_ago, duration_h, watts in planned:
        room = next((r for r in rooms if r.room_type == room_type), None)
        if room is not None:
            w_start = now - timedelta(hours=hours_ago)
            wastage_windows.append({"room_id": room.id, "start": w_start, "end": w_start + timedelta(hours=duration_h), "watts": watts, "duration_h": duration_h})

    readings_count = 0
    attributions_count = 0
    batch: list[EnergyReading] = []
    # Keep map for attributions via object identity after flush
    pending_attr: list[tuple[EnergyReading, list[int], float]] = []

    def flush_batch() -> None:
        nonlocal readings_count, attributions_count, batch, pending_attr
        if not batch:
            return
        db.add_all(batch)
        db.flush()
        attr_rows = []
        for reading, res_ids, kwh in pending_attr:
            if not res_ids:
                continue
            share = kwh / len(res_ids)
            kind = "individual" if len(res_ids) == 1 else "shared"
            for rid in res_ids:
                attr_rows.append(
                    EnergyAttribution(
                        reading_id=reading.id,
                        household_id=household.id,
                        resident_id=rid,
                        room_id=reading.room_id,
                        ts=reading.ts,
                        energy_kwh=round(share, 6),
                        share_ratio=round(1.0 / len(res_ids), 4),
                        attribution_type=kind,
                    )
                )
        if attr_rows:
            db.add_all(attr_rows)
            attributions_count += len(attr_rows)
        readings_count += len(batch)
        db.commit()
        batch = []
        pending_attr = []

    wastage_created = 0
    for hour_offset in range(days * 24):
        ts = start + timedelta(hours=hour_offset)
        if ts >= now:
            break
        hour = ts.hour
        placement = residents_in_rooms_by_hour(hour, rooms, len(resident_ids))
        total_power = 0.0
        for room in rooms:
            device = devices_by_room.get(room.id)
            if device is None:
                continue
            sensor = sensors_by_room.get(room.id, {}).get("pzem004t")
            occ_residents = [resident_ids[i] for i in placement.get(room.id, []) if i < len(resident_ids)]
            if occ_residents:
                power = occupied_load(room.room_type, hour, rng)
            else:
                power = standing_load(room.room_type, rng)
                # historical wastage windows
                for win in wastage_windows:
                    if win["room_id"] == room.id and win["start"] <= ts < win["end"]:
                        power = max(power, win["watts"] + standing_load(room.room_type, rng))
            power = round(max(power, 2.0), 2)
            kwh = power / 1000.0  # one hour interval
            voltage = round(230.0 + rng.uniform(-6, 6), 1)
            current = round(power / voltage, 3)
            reading = EnergyReading(
                household_id=household.id,
                room_id=room.id,
                device_ref=device.id,
                sensor_ref=sensor.id if sensor else None,
                device_id=device.device_id,
                sensor_id=sensor.sensor_id if sensor else "",
                ts=ts,
                voltage=voltage,
                current_a=current,
                power_w=power,
                energy_kwh=kwh,
                frequency=round(50.0 + rng.uniform(-0.15, 0.15), 2),
                power_factor=round(min(max(0.86 + rng.uniform(-0.07, 0.1), 0.6), 1.0), 2),
                source="simulation",
                is_demo=True,
            )
            if device.status != "online":
                device.status = "online"
            device.last_seen_at = max(device.last_seen_at, ts) if device.last_seen_at else ts
            if sensor is not None:
                sensor.status = "online"
                sensor.last_reading_at = ts
            batch.append(reading)
            pending_attr.append((reading, occ_residents, kwh))
            total_power += power
        # Main meter sees room total plus distribution loss / unmonitored circuits
        main_power = round(total_power * 1.07 + 25.0 + rng.uniform(-10, 10), 2)
        if main_device is not None:
            main_device.status = "online"
            main_device.last_seen_at = max(main_device.last_seen_at, ts) if main_device.last_seen_at else ts
            main_reading = EnergyReading(
                household_id=household.id,
                room_id=None,
                device_ref=main_device.id,
                sensor_ref=main_sensor.id if main_sensor else None,
                device_id=main_device.device_id,
                sensor_id=main_sensor.sensor_id if main_sensor else "",
                ts=ts,
                voltage=round(231.0 + rng.uniform(-5, 5), 1),
                current_a=round(main_power / 231.0, 3),
                power_w=main_power,
                energy_kwh=round(main_power / 1000.0, 6),
                frequency=50.0,
                power_factor=0.95,
                source="simulation",
                is_demo=True,
            )
            batch.append(main_reading)
            if main_sensor is not None:
                main_sensor.status = "online"
                main_sensor.last_reading_at = ts
        if len(batch) >= 600:
            flush_batch()
    flush_batch()

    # Historical wastage events
    for win in wastage_windows:
        room = db.get(Room, win["room_id"])
        if room is None:
            continue
        wasted_kwh = (win["watts"] / 1000.0) * win["duration_h"]
        recent = (now - win["start"]).total_seconds() < 48 * 3600
        event = WastageEvent(
            household_id=household.id,
            room_id=room.id,
            detected_at=win["start"] + timedelta(minutes=50),
            power_w=win["watts"],
            duration_seconds=int(win["duration_h"] * 3600),
            occupancy_status="unoccupied",
            detection_reason=(
                f"Historical DEMO event: {win['watts']:.0f} W consumed in the {room.name} while it was unoccupied "
                f"for {int(win['duration_h'] * 60)} minutes (threshold {wastage.effective_threshold(room, hs):.0f} W)."
            ),
            trigger="rule",
            severity=wastage.classify_rule_severity(win["watts"], int(win["duration_h"] * 3600), hs),
            recommended_action=wastage.recommended_action(room, win["watts"]),
            status="open" if recent else "resolved",
            estimated_wasted_kwh=round(wasted_kwh, 4),
            estimated_cost=round(wasted_kwh * tariff, 2),
            is_demo=True,
            resolved_at=None if recent else win["end"] + timedelta(hours=1),
            resolved_by=None if recent else "auto-resolved (historical seed)",
        )
        db.add(event)
        wastage_created += 1
        if recent:
            db.add(
                Notification(
                    household_id=household.id,
                    room_id=room.id,
                    alert_type="unoccupied_room_consumption",
                    severity=event.severity,
                    title=f"Electricity used in unoccupied {room.name}",
                    message=f"{win['watts']:.0f} W was consumed in the {room.name} while it was unoccupied.",
                    suggested_action=event.recommended_action,
                    email_status="skipped",
                    is_demo=True,
                )
            )
    db.commit()

    # Room occupancy refreshed to "unknown" until live data arrives.
    for room in rooms:
        room.occupancy_status = "unknown"
    db.commit()
    return {"readings": readings_count, "attributions": attributions_count, "wastage": wastage_created}


def seed_household_history(db: Session, household: Household, days: int = 30, is_demo: bool = True) -> dict[str, int]:
    return _seed_history(db, household, days=days, is_demo=is_demo)


def ensure_demo_household(db: Session) -> Household | None:
    if not settings.seed_demo_data:
        return None
    existing = db.query(Household).filter(Household.name == DEMO_HOUSEHOLD_NAME).first()
    if existing is not None:
        if settings.auto_start_simulation and existing.simulation_status == "stopped":
            existing.simulation_status = "running"
            db.commit()
        return existing
    household = create_household_bundle(
        db,
        name=DEMO_HOUSEHOLD_NAME,
        address="221B Lakeview Avenue, Bengaluru (DEMO)",
        is_demo=True,
    )
    aarav, _ = create_resident_profile(db, household_id=household.id, full_name="Aarav Sharma", email="aarav.demo@example.com", mobile="9876543210")
    meera, _ = create_resident_profile(db, household_id=household.id, full_name="Meera Sharma", email="meera.demo@example.com", mobile="9876543211")
    summary = _seed_history(db, household, days=45, is_demo=True)
    for device in db.query(ESP32Device).filter(ESP32Device.household_id == household.id).all():
        if device.device_type != "gateway":
            device.status = "online"
            device.last_seen_at = utcnow()
    household.last_sync_at = utcnow()
    household.simulation_status = "running" if settings.auto_start_simulation else "stopped"
    db.commit()
    logger.info("Demo household seeded: %s (residents: %s, %s)", summary, aarav.full_name, meera.full_name)
    try:
        forecast_household(db, household)
        recommendations.generate_recommendations(db, household.id, is_demo=True)
    except Exception:  # noqa: BLE001
        logger.exception("Initial forecast/recommendations failed for demo household")
        db.rollback()
    return household


def bootstrap_database(db: Session) -> dict:
    """Run at startup: roles, host, anomaly model, demo household."""
    ensure_roles_and_host(db)
    try:
        anomaly_meta = train_anomaly_model(db, force=False)
        if not anomaly_meta or "trained_at" not in anomaly_meta:
            anomaly_meta = train_anomaly_model(db, force=True)
    except Exception:  # noqa: BLE001
        logger.exception("Anomaly model training failed at startup")
        anomaly_meta = {"trained": False}
    demo = ensure_demo_household(db)
    return {"anomaly_model": anomaly_meta, "demo_household_id": demo.id if demo else None}
