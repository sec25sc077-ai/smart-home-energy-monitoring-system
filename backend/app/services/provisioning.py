"""Household, room, device and resident provisioning helpers."""
from __future__ import annotations

import secrets
from typing import Any

from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    DeviceConfiguration,
    ESP32Device,
    EnergySensor,
    Household,
    HouseholdSettings,
    Resident,
    Room,
    User,
    Wearable,
)
from app.core.security import role_id_for

DEFAULT_ROOMS: list[tuple[str, str]] = [
    ("Living Room", "living"),
    ("Bedroom 1", "bedroom"),
    ("Kitchen", "kitchen"),
    ("Bathroom", "bathroom"),
    ("Study Room", "study"),
]


def _new_wearable_id() -> str:
    return f"BLE-{secrets.token_hex(3).upper()}"


def create_household_bundle(
    db: Session,
    *,
    name: str,
    address: str,
    tariff_rate: float | None = None,
    monthly_budget: float | None = None,
    is_demo: bool = False,
    created_by_user_id: int | None = None,
) -> Household:
    household = Household(
        name=name.strip(),
        address=address.strip(),
        created_by_user_id=created_by_user_id,
        is_demo=is_demo,
    )
    db.add(household)
    db.flush()

    hs = HouseholdSettings(
        household_id=household.id,
        tariff_rate=tariff_rate if tariff_rate is not None else settings.default_tariff,
        currency=settings.default_currency,
        monthly_budget=monthly_budget if monthly_budget is not None else settings.default_monthly_budget,
        wastage_power_threshold_w=settings.default_wastage_threshold_w,
        wastage_duration_seconds=settings.default_wastage_duration_seconds,
        occupancy_timeout_seconds=settings.occupancy_timeout_seconds,
        ble_presence_ttl_seconds=settings.ble_presence_ttl_seconds,
        high_power_threshold_w=2000.0,
        notify_email=True,
        notify_in_app=True,
    )
    db.add(hs)

    hh = household.id
    # Gateway
    gateway = ESP32Device(
        household_id=hh,
        device_id=f"GW-{hh:03d}",
        name=f"Edge Gateway {hh:03d}",
        device_type="gateway",
        firmware_version="1.0.0",
        ip_address="192.168.1.10",
        status="online",
    )
    db.add(gateway)
    db.flush()
    db.add(DeviceConfiguration(esp32_device_id=gateway.id, config_json={"buffer_limit": 5000, "sync_interval_seconds": 30, "mqtt_broker": settings.mqtt_broker_url or "mqtt://localhost:1883"}, updated_by="provisioning"))

    # Main EB meter node
    main_device = ESP32Device(
        household_id=hh,
        device_id=f"ESP32-MAIN-{hh:03d}",
        name="Main EB Meter Node",
        device_type="main_meter",
        firmware_version="1.0.0",
        ip_address="192.168.1.11",
        status="offline",
    )
    db.add(main_device)
    db.flush()
    db.add(
        EnergySensor(
            household_id=hh,
            room_id=None,
            esp32_device_id=main_device.id,
            sensor_id=f"PZEM-MAIN-{hh:03d}",
            sensor_type="main_meter",
        )
    )
    db.add(DeviceConfiguration(esp32_device_id=main_device.id, config_json={"report_interval_seconds": 10, "calibration_factor": 1.0, "pzem_address": 1}, updated_by="provisioning"))

    # Rooms + room nodes (PZEM + PIR + BLE receiver per room)
    for index, (room_name, room_type) in enumerate(DEFAULT_ROOMS, start=1):
        room = Room(household_id=hh, name=room_name, room_type=room_type, occupancy_status="unknown")
        db.add(room)
        db.flush()
        device = ESP32Device(
            household_id=hh,
            room_id=room.id,
            device_id=f"ESP32-R{index}-{hh:03d}",
            name=f"{room_name} Node",
            device_type="room_node",
            firmware_version="1.0.0",
            ip_address=f"192.168.1.{11 + index}",
            status="offline",
        )
        db.add(device)
        db.flush()
        db.add_all(
            [
                EnergySensor(household_id=hh, room_id=room.id, esp32_device_id=device.id, sensor_id=f"PZEM-R{index}-{hh:03d}", sensor_type="pzem004t"),
                EnergySensor(household_id=hh, room_id=room.id, esp32_device_id=device.id, sensor_id=f"PIR-R{index}-{hh:03d}", sensor_type="pir"),
                EnergySensor(household_id=hh, room_id=room.id, esp32_device_id=device.id, sensor_id=f"BLE-R{index}-{hh:03d}", sensor_type="ble_receiver"),
            ]
        )
        db.add(
            DeviceConfiguration(
                esp32_device_id=device.id,
                config_json={"report_interval_seconds": 10, "calibration_factor": 1.0, "pzem_address": 1, "pir_timeout_seconds": 180, "ble_scan_ms": 2000},
                updated_by="provisioning",
            )
        )

    db.commit()
    db.refresh(household)
    return household


def create_resident_profile(
    db: Session,
    *,
    household_id: int,
    full_name: str,
    email: str = "",
    mobile: str = "",
    user_id: int | None = None,
    wearable_id: str | None = None,
) -> tuple[Resident, Wearable]:
    resident = Resident(
        household_id=household_id,
        user_id=user_id,
        full_name=full_name.strip(),
        email=(email or "").strip().lower(),
        mobile=mobile or "",
    )
    db.add(resident)
    db.flush()
    wid = (wearable_id or "").strip().upper() or _new_wearable_id()
    while db.query(Wearable).filter(Wearable.wearable_id == wid).first() is not None:
        wid = _new_wearable_id()
    wearable = Wearable(resident_id=resident.id, household_id=household_id, wearable_id=wid, status="active", battery_pct=92)
    db.add(wearable)
    db.commit()
    db.refresh(resident)
    db.refresh(wearable)
    return resident, wearable


def register_resident_account(
    db: Session,
    *,
    full_name: str,
    email: str,
    mobile: str,
    password_hash: str,
    household_name: str,
    address: str,
) -> tuple[User, Household, Resident]:
    """Create household + default rooms/devices + resident profile + locked user."""
    household = create_household_bundle(db, name=household_name, address=address)
    resident_role = role_id_for(db, "resident")
    user = User(
        email=email.lower().strip(),
        password_hash=password_hash,
        full_name=full_name.strip(),
        mobile=mobile,
        role_id=resident_role,
        household_id=household.id,
        is_active=True,
        email_verified_at=None,
    )
    db.add(user)
    db.flush()
    resident, _wearable = create_resident_profile(
        db, household_id=household.id, full_name=full_name, email=email, mobile=mobile, user_id=user.id
    )
    household.created_by_user_id = user.id
    db.commit()
    db.refresh(user)
    db.refresh(household)
    return user, household, resident


def add_room_with_node(db: Session, household_id: int, name: str, room_type: str = "general") -> Room:
    room = Room(household_id=household_id, name=name.strip(), room_type=room_type or "general", occupancy_status="unknown")
    db.add(room)
    db.flush()
    hh = household_id
    existing_rooms = db.query(Room).filter(Room.household_id == hh).count()
    seq = existing_rooms + 1
    while db.query(ESP32Device).filter(ESP32Device.device_id == f"ESP32-R{seq}-{hh:03d}").first() is not None:
        seq += 1
    device = ESP32Device(
        household_id=hh,
        room_id=room.id,
        device_id=f"ESP32-R{seq}-{hh:03d}",
        name=f"{room.name} Node",
        device_type="room_node",
        ip_address=f"192.168.1.{20 + seq}",
        status="offline",
    )
    db.add(device)
    db.flush()
    db.add_all(
        [
            EnergySensor(household_id=hh, room_id=room.id, esp32_device_id=device.id, sensor_id=f"PZEM-R{seq}-{hh:03d}", sensor_type="pzem004t"),
            EnergySensor(household_id=hh, room_id=room.id, esp32_device_id=device.id, sensor_id=f"PIR-R{seq}-{hh:03d}", sensor_type="pir"),
            EnergySensor(household_id=hh, room_id=room.id, esp32_device_id=device.id, sensor_id=f"BLE-R{seq}-{hh:03d}", sensor_type="ble_receiver"),
        ]
    )
    db.add(DeviceConfiguration(esp32_device_id=device.id, config_json={"report_interval_seconds": 10, "calibration_factor": 1.0, "pzem_address": 1}, updated_by="provisioning"))
    db.commit()
    db.refresh(room)
    return room


def register_device(db: Session, household_id: int, device_id: str, name: str, device_type: str, room_id: int | None, sensor_type: str | None = None, firmware_version: str = "1.0.0", ip_address: str | None = None) -> ESP32Device:
    device = ESP32Device(
        household_id=household_id,
        room_id=room_id,
        device_id=device_id,
        name=name,
        device_type=device_type,
        firmware_version=firmware_version,
        ip_address=ip_address,
        status="offline",
    )
    db.add(device)
    db.flush()
    if sensor_type:
        db.add(EnergySensor(household_id=household_id, room_id=room_id, esp32_device_id=device.id, sensor_id=f"S-{device_id}-{sensor_type.upper()[:8]}"[:64], sensor_type=sensor_type))
    db.add(DeviceConfiguration(esp32_device_id=device.id, config_json={"report_interval_seconds": 10, "calibration_factor": 1.0}, updated_by="host"))
    db.commit()
    db.refresh(device)
    return device


def device_payload(device: ESP32Device, db: Session | None = None) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": device.id,
        "household_id": device.household_id,
        "room_id": device.room_id,
        "device_id": device.device_id,
        "name": device.name,
        "device_type": device.device_type,
        "firmware_version": device.firmware_version,
        "ip_address": device.ip_address,
        "status": device.status,
        "last_seen_at": device.last_seen_at.isoformat() if device.last_seen_at else None,
        "last_sync_at": device.last_sync_at.isoformat() if device.last_sync_at else None,
        "is_active": device.is_active,
        "created_at": device.created_at.isoformat(),
    }
    if db is not None:
        room = db.get(Room, device.room_id) if device.room_id else None
        data["room_name"] = room.name if room else None
        sensors = db.query(EnergySensor).filter(EnergySensor.esp32_device_id == device.id).all()
        data["sensors"] = [
            {
                "id": s.id,
                "sensor_id": s.sensor_id,
                "sensor_type": s.sensor_type,
                "room_id": s.room_id,
                "status": s.status,
                "is_active": s.is_active,
                "last_reading_at": s.last_reading_at.isoformat() if s.last_reading_at else None,
            }
            for s in sensors
        ]
        config = db.query(DeviceConfiguration).filter(DeviceConfiguration.esp32_device_id == device.id).first()
        data["config"] = config.config_json if config else {}
    return data
