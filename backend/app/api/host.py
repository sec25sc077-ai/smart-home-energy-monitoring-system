"""Host / admin portal APIs. Every endpoint requires a verified host session
(enforced by the require_host dependency on the server, not in the browser)."""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.security import HTTPBearer
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.core.rate_limit import reset_rate_limits as _unused_reset  # noqa: F401
from app.core.security import audit, client_ip, require_host, role_id_for, user_role_name
from app.database.db import get_db
from app.ml.anomaly import anomaly_model_status, train_anomaly_model
from app.ml.forecast import forecast_household, forecast_payload
from app.models import (
    AuditLog,
    BLEDetectionEvent,
    ContactMessage,
    DeviceConfiguration,
    ESP32Device,
    EnergyAttribution,
    EnergyPrediction,
    EnergyReading,
    EnergySensor,
    Household,
    HouseholdSettings,
    ModelVersion,
    Notification,
    OccupancyEvent,
    OTPVerification,
    Recommendation,
    Resident,
    Role,
    Room,
    User,
    UserSession,
    WastageEvent,
    Wearable,
    utcnow,
)
from app.schemas.schemas import (
    DeviceCreate,
    DeviceUpdate,
    HostSystemSettings,
    HouseholdCreate,
    HouseholdUpdate,
    ResidentCreate,
    ResidentUpdate,
    RoomCreate,
    RoomUpdate,
    SensorUpdate,
    UserAdminUpdate,
    WastageStatusUpdate,
)
from app.services import analytics, ingest, occupancy, provisioning, realtime, reporting, system_settings
from app.services import recommendations as recommendation_service
from app.services.mqtt_bridge import mqtt_status

router = APIRouter(prefix="/host", tags=["host"])


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _get_household(db: Session, household_id: int) -> Household:
    household = db.get(Household, household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    return household


def _household_brief(db: Session, household: Household) -> dict[str, Any]:
    hs = household.settings
    tariff = hs.tariff_rate if hs else settings.default_tariff
    now = utcnow()
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = today.replace(day=1)
    rooms = db.query(func.count(Room.id)).filter(Room.household_id == household.id, Room.is_active.is_(True)).scalar() or 0
    residents = db.query(func.count(Resident.id)).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).scalar() or 0
    devices = db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.is_active.is_(True)).all()
    today_kwh = analytics.total_kwh(db, household.id, today, now)
    month_kwh = analytics.total_kwh(db, household.id, month_start, now)
    open_wastage = db.query(func.count(WastageEvent.id)).filter(WastageEvent.household_id == household.id, WastageEvent.status == "open").scalar() or 0
    unread = db.query(func.count(Notification.id)).filter(Notification.household_id == household.id, Notification.is_read.is_(False)).scalar() or 0
    power = analytics.current_power(db, household.id)
    return {
        "id": household.id,
        "name": household.name,
        "address": household.address,
        "is_active": household.is_active,
        "is_demo": household.is_demo,
        "simulation_status": household.simulation_status,
        "created_at": household.created_at.isoformat(),
        "last_sync_at": household.last_sync_at.isoformat() if household.last_sync_at else None,
        "residents": int(residents),
        "rooms": int(rooms),
        "devices_total": len(devices),
        "devices_online": sum(1 for d in devices if d.status == "online"),
        "current_power_w": power["household_power_w"],
        "today_kwh": round(today_kwh, 3),
        "today_cost": round(today_kwh * tariff, 2),
        "month_kwh": round(month_kwh, 3),
        "month_cost": round(month_kwh * tariff, 2),
        "open_wastage": int(open_wastage),
        "unread_alerts": int(unread),
        "tariff_rate": tariff,
        "monthly_budget": hs.monthly_budget if hs else 0.0,
        "currency": hs.currency if hs else "INR",
    }


def _resident_row(db: Session, resident: Resident, presence: dict[int, dict[str, Any]], room_names: dict[int, str], household_names: dict[int, str], wearable: Wearable | None) -> dict[str, Any]:
    user = db.get(User, resident.user_id) if resident.user_id else None
    spot = presence.get(resident.id)
    return {
        "id": resident.id,
        "household_id": resident.household_id,
        "household_name": household_names.get(resident.household_id),
        "user_id": resident.user_id,
        "account_active": user.is_active if user else None,
        "account_email": user.email if user else None,
        "account_locked": bool(user.locked_until and user.locked_until > utcnow()) if user else False,
        "full_name": resident.full_name,
        "email": resident.email,
        "mobile": resident.mobile,
        "is_active": resident.is_active,
        "wearable_id": wearable.wearable_id if wearable else None,
        "wearable_status": wearable.status if wearable else "unassigned",
        "wearable_battery_pct": wearable.battery_pct if wearable else None,
        "last_detected_at": wearable.last_detected_at.isoformat() if wearable and wearable.last_detected_at else None,
        "current_room_id": spot["room_id"] if spot else None,
        "current_room_name": room_names.get(spot["room_id"]) if spot else None,
        "rssi": spot["rssi"] if spot else None,
        "created_at": resident.created_at.isoformat(),
    }


def _write_config(db: Session, device: ESP32Device, config: dict[str, Any], actor: str) -> None:
    row = db.query(DeviceConfiguration).filter(DeviceConfiguration.esp32_device_id == device.id).first()
    if row is None:
        row = DeviceConfiguration(esp32_device_id=device.id, config_json=config, updated_by=actor)
        db.add(row)
    else:
        row.config_json = config
        row.updated_by = actor


# --------------------------------------------------------------------------- #
# Overview
# --------------------------------------------------------------------------- #
@router.get("/dashboard")
def host_dashboard(host: User = Depends(require_host), db: Session = Depends(get_db)):
    households = db.query(Household).order_by(Household.id.asc()).all()
    summaries = [_household_brief(db, h) for h in households]
    devices = db.query(ESP32Device).all()
    sensors = db.query(EnergySensor).all()
    now = utcnow()
    since_7d = now - timedelta(days=7)
    wastage_7d = db.query(WastageEvent).filter(WastageEvent.detected_at >= since_7d).all()
    open_wastage = db.query(func.count(WastageEvent.id)).filter(WastageEvent.status == "open").scalar() or 0
    unread_alerts = db.query(func.count(Notification.id)).filter(Notification.is_read.is_(False)).scalar() or 0
    recent_audit = db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(10).all()
    day = func.date(WastageEvent.detected_at)
    trend_rows = (
        db.query(day.label("d"), func.count(WastageEvent.id))
        .filter(WastageEvent.detected_at >= now - timedelta(days=14))
        .group_by(day)
        .order_by(day.asc())
        .all()
    )
    return {
        "totals": {
            "households": len(households),
            "households_active": sum(1 for h in households if h.is_active),
            "residents": sum(s["residents"] for s in summaries),
            "rooms": sum(s["rooms"] for s in summaries),
            "devices": len(devices),
            "devices_online": sum(1 for d in devices if d.status == "online" and d.is_active),
            "sensors": len(sensors),
            "sensors_online": sum(1 for s in sensors if s.status == "online" and s.is_active),
            "open_wastage": int(open_wastage),
            "unread_alerts": int(unread_alerts),
            "wastage_events_7d": len(wastage_7d),
            "wastage_cost_7d": round(sum(float(e.estimated_cost or 0) for e in wastage_7d), 2),
            "today_kwh": round(sum(s["today_kwh"] for s in summaries), 3),
            "month_kwh": round(sum(s["month_kwh"] for s in summaries), 3),
            "today_cost": round(sum(s["today_cost"] for s in summaries), 2),
            "households_simulating": sum(1 for s in summaries if s["simulation_status"] == "running"),
        },
        "households": summaries,
        "wastage_trend": [{"date": str(d)[:10], "count": int(c)} for d, c in trend_rows],
        "recent_audit": [
            {"id": a.id, "actor_email": a.actor_email, "actor_role": a.actor_role, "action": a.action, "entity": a.entity, "entity_id": a.entity_id, "detail": a.detail, "created_at": a.created_at.isoformat()}
            for a in recent_audit
        ],
        "system": {
            "environment": settings.environment,
            "database": "SQLite (local fallback)" if settings.is_sqlite else "PostgreSQL",
            "email_provider": settings.email_provider,
            "email_configured": settings.email_configured,
            "mqtt": mqtt_status(),
            "simulation_tick_seconds": settings.sim_tick_seconds,
            "anomaly_model": anomaly_model_status(),
            "websocket_clients": realtime.hub.connection_count,
        },
    }


# --------------------------------------------------------------------------- #
# Households
# --------------------------------------------------------------------------- #
@router.get("/households")
def host_households(host: User = Depends(require_host), db: Session = Depends(get_db)):
    households = db.query(Household).order_by(Household.id.asc()).all()
    return {"count": len(households), "households": [_household_brief(db, h) for h in households]}


@router.post("/households", status_code=201)
def host_create_household(payload: HouseholdCreate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    if db.query(Household).filter(Household.name.ilike(payload.name.strip())).first() is not None:
        raise HTTPException(status_code=409, detail="A household with this name already exists.")
    household = provisioning.create_household_bundle(
        db,
        name=payload.name,
        address=payload.address,
        tariff_rate=payload.tariff_rate,
        monthly_budget=payload.monthly_budget,
        is_demo=False,
    )
    if payload.owner_name:
        provisioning.create_resident_profile(db, household_id=household.id, full_name=payload.owner_name, email=str(payload.owner_email) if payload.owner_email else "", mobile="")
    if settings.seed_demo_data:
        try:
            from app.services.seed import seed_household_history

            seed_household_history(db, household, days=30, is_demo=True)
            household.simulation_status = "running" if settings.auto_start_simulation else "stopped"
            db.commit()
            forecast_household(db, household)
            recommendation_service.generate_recommendations(db, household.id, is_demo=True)
        except Exception:  # noqa: BLE001
            db.rollback()
    audit(db, host.email, "household_created", "household", household.id, f"name={household.name}", user=host, ip=client_ip(request))
    return {"message": "Household created with default rooms, devices and sensors.", "household": _household_brief(db, _get_household(db, household.id))}


@router.get("/households/{household_id}")
def host_household_detail(household_id: int, host: User = Depends(require_host), db: Session = Depends(get_db)):
    household = _get_household(db, household_id)
    hs = household.settings
    rooms = db.query(Room).filter(Room.household_id == household.id).order_by(Room.id).all()
    residents = db.query(Resident).filter(Resident.household_id == household.id).order_by(Resident.id).all()
    wearables = {w.resident_id: w for w in db.query(Wearable).filter(Wearable.household_id == household.id).all()}
    presence = occupancy.ble_presence(db, household.id, hs.ble_presence_ttl_seconds if hs else None)
    room_names = {r.id: r.name for r in rooms}
    return {
        "household": _household_brief(db, household),
        "settings": {
            "tariff_rate": hs.tariff_rate if hs else None,
            "currency": hs.currency if hs else None,
            "monthly_budget": hs.monthly_budget if hs else None,
            "wastage_power_threshold_w": hs.wastage_power_threshold_w if hs else None,
            "wastage_duration_seconds": hs.wastage_duration_seconds if hs else None,
            "occupancy_timeout_seconds": hs.occupancy_timeout_seconds if hs else None,
            "ble_presence_ttl_seconds": hs.ble_presence_ttl_seconds if hs else None,
            "high_power_threshold_w": hs.high_power_threshold_w if hs else None,
            "notify_in_app": hs.notify_in_app if hs else None,
            "notify_email": hs.notify_email if hs else None,
        },
        "rooms": [{"id": r.id, "name": r.name, "room_type": r.room_type, "occupancy_status": r.occupancy_status, "is_active": r.is_active} for r in rooms],
        "residents": [_resident_row(db, r, presence, room_names, {household.id: household.name}, wearables.get(r.id)) for r in residents],
        "forecast": forecast_payload(db, household),
    }


@router.patch("/households/{household_id}")
def host_update_household(household_id: int, payload: HouseholdUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    household = _get_household(db, household_id)
    hs = household.settings
    changes: list[str] = []
    if payload.name is not None and payload.name.strip() != household.name:
        if db.query(Household).filter(Household.name.ilike(payload.name.strip()), Household.id != household.id).first() is not None:
            raise HTTPException(status_code=409, detail="Another household already uses this name.")
        household.name = payload.name.strip()
        changes.append("name")
    if payload.address is not None:
        household.address = payload.address.strip()
        changes.append("address")
    if payload.is_active is not None:
        household.is_active = payload.is_active
        changes.append("is_active")
        if not payload.is_active:
            household.simulation_status = "paused"
    if hs is not None:
        for field in ("tariff_rate", "monthly_budget", "wastage_power_threshold_w", "wastage_duration_seconds", "occupancy_timeout_seconds"):
            value = getattr(payload, field)
            if value is not None:
                setattr(hs, field, value)
                changes.append(field)
    db.commit()
    audit(db, host.email, "household_updated", "household", household.id, ", ".join(changes), user=host, ip=client_ip(request))
    return {"message": "Household updated.", "household": _household_brief(db, household)}


# --------------------------------------------------------------------------- #
# Residents & users
# --------------------------------------------------------------------------- #
@router.get("/residents")
def host_residents(household_id: int | None = None, include_inactive: bool = True, host: User = Depends(require_host), db: Session = Depends(get_db)):
    query = db.query(Resident)
    if household_id is not None:
        query = query.filter(Resident.household_id == household_id)
    if not include_inactive:
        query = query.filter(Resident.is_active.is_(True))
    residents = query.order_by(Resident.id.asc()).all()
    household_names = {h.id: h.name for h in db.query(Household).all()}
    room_names = {r.id: r.name for r in db.query(Room).all()}
    wearables = {w.resident_id: w for w in db.query(Wearable).all()}
    presence_by_household: dict[int, dict[int, dict[str, Any]]] = {}
    rows = []
    for resident in residents:
        if resident.household_id not in presence_by_household:
            hs = db.query(HouseholdSettings).filter(HouseholdSettings.household_id == resident.household_id).first()
            presence_by_household[resident.household_id] = occupancy.ble_presence(db, resident.household_id, hs.ble_presence_ttl_seconds if hs else None)
        rows.append(_resident_row(db, resident, presence_by_household[resident.household_id], room_names, household_names, wearables.get(resident.id)))
    return {"count": len(rows), "residents": rows}


@router.post("/residents", status_code=201)
def host_create_resident(payload: ResidentCreate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    household = _get_household(db, payload.household_id)
    if payload.wearable_id and db.query(Wearable).filter(Wearable.wearable_id == payload.wearable_id.upper()).first():
        raise HTTPException(status_code=409, detail="That wearable ID is already assigned.")
    resident, wearable = provisioning.create_resident_profile(
        db,
        household_id=household.id,
        full_name=payload.full_name,
        email=str(payload.email) if payload.email else "",
        mobile=payload.mobile or "",
        wearable_id=payload.wearable_id,
    )
    audit(db, host.email, "resident_created", "resident", resident.id, f"household={household.id} wearable={wearable.wearable_id}", user=host, ip=client_ip(request))
    return {"message": "Resident profile created with a BLE wearable.", "resident_id": resident.id, "wearable_id": wearable.wearable_id, "household_id": household.id}


@router.patch("/residents/{resident_id}")
def host_update_resident(resident_id: int, payload: ResidentUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    resident = db.get(Resident, resident_id)
    if resident is None:
        raise HTTPException(status_code=404, detail="Resident not found")
    changes: list[str] = []
    old_household = resident.household_id
    if payload.household_id is not None and payload.household_id != resident.household_id:
        _get_household(db, payload.household_id)
        resident.household_id = payload.household_id
        for wearable in db.query(Wearable).filter(Wearable.resident_id == resident.id).all():
            wearable.household_id = payload.household_id
        if resident.user_id:
            user = db.get(User, resident.user_id)
            if user is not None:
                user.household_id = payload.household_id
        changes.append(f"household {old_household}->{payload.household_id}")
    if payload.full_name is not None:
        resident.full_name = payload.full_name.strip()
        if resident.user_id:
            user = db.get(User, resident.user_id)
            if user is not None:
                user.full_name = resident.full_name
        changes.append("full_name")
    if payload.email is not None:
        resident.email = str(payload.email).lower()
        changes.append("email")
    if payload.mobile is not None:
        resident.mobile = payload.mobile
        if resident.user_id:
            user = db.get(User, resident.user_id)
            if user is not None:
                user.mobile = payload.mobile
        changes.append("mobile")
    if payload.is_active is not None:
        resident.is_active = payload.is_active
        changes.append("is_active")
        if not payload.is_active:
            for wearable in db.query(Wearable).filter(Wearable.resident_id == resident.id).all():
                wearable.status = "inactive"
        elif resident.wearable and resident.wearable.status == "inactive":
            resident.wearable.status = "active"
    if payload.wearable_id is not None:
        new_id = payload.wearable_id.strip().upper()
        wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first()
        existing = db.query(Wearable).filter(Wearable.wearable_id == new_id).first()
        if existing is not None and existing.resident_id != resident.id:
            raise HTTPException(status_code=409, detail="That wearable ID is already assigned to another resident.")
        if new_id:
            if wearable is None:
                db.add(Wearable(resident_id=resident.id, household_id=resident.household_id, wearable_id=new_id, status="active", battery_pct=100))
            else:
                wearable.wearable_id = new_id
            changes.append("wearable_id")
    db.commit()
    audit(db, host.email, "resident_updated", "resident", resident.id, ", ".join(changes), user=host, ip=client_ip(request))
    return {"message": "Resident updated.", "resident_id": resident.id, "updated": changes}


@router.get("/users")
def host_users(role: str | None = None, host: User = Depends(require_host), db: Session = Depends(get_db)):
    query = db.query(User).order_by(User.id.asc())
    users = query.all()
    household_names = {h.id: h.name for h in db.query(Household).all()}
    resident_by_user = {r.user_id: r for r in db.query(Resident).filter(Resident.user_id.isnot(None)).all()}
    out = []
    for user in users:
        role_name = user_role_name(user)
        if role and role_name != role:
            continue
        resident = resident_by_user.get(user.id)
        wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first() if resident else None
        out.append(
            {
                "id": user.id,
                "email": user.email,
                "full_name": user.full_name,
                "mobile": user.mobile,
                "role": role_name,
                "household_id": user.household_id,
                "household_name": household_names.get(user.household_id) if user.household_id else None,
                "resident_id": resident.id if resident else None,
                "wearable_id": wearable.wearable_id if wearable else None,
                "is_active": user.is_active,
                "email_verified": user.email_verified_at is not None,
                "locked": bool(user.locked_until and user.locked_until > utcnow()),
                "locked_until": user.locked_until.isoformat() if user.locked_until else None,
                "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
                "created_at": user.created_at.isoformat(),
            }
        )
    return {"count": len(out), "users": out}


@router.patch("/users/{user_id}")
def host_update_user(user_id: int, payload: UserAdminUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    if user_role_name(user) == "host":
        raise HTTPException(status_code=403, detail="Host accounts cannot be modified through user management.")
    changes: list[str] = []
    if payload.is_active is not None:
        user.is_active = payload.is_active
        changes.append(f"is_active={payload.is_active}")
        if not payload.is_active:
            for session in db.query(UserSession).filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)).all():
                session.revoked_at = utcnow()
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        resident = db.query(Resident).filter(Resident.user_id == user.id).first()
        if resident is not None:
            resident.full_name = user.full_name
        changes.append("full_name")
    if payload.mobile is not None:
        user.mobile = payload.mobile
        changes.append("mobile")
    if payload.unlock:
        user.locked_until = None
        user.failed_login_attempts = 0
        changes.append("unlocked")
    if payload.household_id is not None:
        _get_household(db, payload.household_id)
        user.household_id = payload.household_id
        changes.append(f"household_id={payload.household_id}")
    if payload.resident_id is not None:
        resident = db.get(Resident, payload.resident_id)
        if resident is None:
            raise HTTPException(status_code=404, detail="Resident not found")
        if resident.user_id is not None and resident.user_id != user.id:
            raise HTTPException(status_code=409, detail="That resident is already linked to another account.")
        existing_link = db.query(Resident).filter(Resident.user_id == user.id, Resident.id != resident.id).first()
        if existing_link is not None:
            existing_link.user_id = None
        resident.user_id = user.id
        user.household_id = resident.household_id
        changes.append(f"resident_id={resident.id}")
    db.commit()
    audit(db, host.email, "user_updated", "user", user.id, ", ".join(changes), user=host, ip=client_ip(request))
    return {"message": "User updated. Roles cannot be changed from this endpoint.", "user_id": user.id, "updated": changes}


# --------------------------------------------------------------------------- #
# Devices & sensors
# --------------------------------------------------------------------------- #
@router.get("/devices")
def host_devices(household_id: int | None = None, host: User = Depends(require_host), db: Session = Depends(get_db)):
    query = db.query(ESP32Device)
    if household_id is not None:
        query = query.filter(ESP32Device.household_id == household_id)
    devices = query.order_by(ESP32Device.household_id.asc(), ESP32Device.id.asc()).all()
    household_names = {h.id: h.name for h in db.query(Household).all()}
    rows = []
    for device in devices:
        row = provisioning.device_payload(device, db)
        row["household_name"] = household_names.get(device.household_id)
        rows.append(row)
    return {"count": len(rows), "devices": rows}


@router.post("/devices", status_code=201)
def host_create_device(payload: DeviceCreate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    household = _get_household(db, payload.household_id)
    if db.query(ESP32Device).filter(ESP32Device.device_id == payload.device_id).first() is not None:
        raise HTTPException(status_code=409, detail="A device with this device_id is already registered.")
    room_id = payload.room_id
    if room_id is not None:
        room = db.get(Room, room_id)
        if room is None or room.household_id != household.id:
            raise HTTPException(status_code=422, detail="Room does not belong to this household")
    elif payload.device_type == "room_node":
        raise HTTPException(status_code=422, detail="Room nodes must be assigned to a room.")
    sensor_type = payload.sensor_type
    if sensor_type is None:
        sensor_type = "main_meter" if payload.device_type == "main_meter" else ("pzem004t" if payload.device_type == "room_node" and room_id else None)
    device = provisioning.register_device(db, household.id, payload.device_id, payload.name, payload.device_type, room_id, sensor_type, payload.firmware_version, payload.ip_address)
    audit(db, host.email, "device_registered", "device", device.id, f"device_id={device.device_id} household={household.id}", user=host, ip=client_ip(request))
    return {"message": "Device registered. Configure its MQTT topics using the docs in /docs/HARDWARE.md.", "device": provisioning.device_payload(device, db)}


@router.patch("/devices/{device_pk}")
def host_update_device(device_pk: int, payload: DeviceUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    device = db.get(ESP32Device, device_pk)
    if device is None:
        raise HTTPException(status_code=404, detail="Device not found")
    changes: list[str] = []
    if payload.room_id is not None:
        room = db.get(Room, payload.room_id)
        if room is None or room.household_id != device.household_id:
            raise HTTPException(status_code=422, detail="Room does not belong to the device's household")
        device.room_id = room.id
        for sensor in db.query(EnergySensor).filter(EnergySensor.esp32_device_id == device.id, EnergySensor.sensor_type == "pzem004t").all():
            sensor.room_id = room.id
        changes.append(f"room_id={room.id}")
    for field in ("name", "device_type", "firmware_version", "ip_address"):
        value = getattr(payload, field)
        if value is not None:
            setattr(device, field, value.strip() if isinstance(value, str) else value)
            changes.append(field)
    if payload.is_active is not None:
        device.is_active = payload.is_active
        if not payload.is_active:
            device.status = "offline"
        changes.append(f"is_active={payload.is_active}")
    if payload.config is not None:
        _write_config(db, device, payload.config, host.email)
        changes.append("config")
    db.commit()
    audit(db, host.email, "device_updated", "device", device.id, ", ".join(changes), user=host, ip=client_ip(request))
    return {"message": "Device updated.", "device": provisioning.device_payload(device, db)}


@router.get("/sensors")
def host_sensors(household_id: int | None = None, host: User = Depends(require_host), db: Session = Depends(get_db)):
    query = db.query(EnergySensor)
    if household_id is not None:
        query = query.filter(EnergySensor.household_id == household_id)
    sensors = query.order_by(EnergySensor.household_id.asc(), EnergySensor.id.asc()).all()
    devices = {d.id: d for d in db.query(ESP32Device).all()}
    rooms = {r.id: r for r in db.query(Room).all()}
    household_names = {h.id: h.name for h in db.query(Household).all()}
    rows = []
    for s in sensors:
        device = devices.get(s.esp32_device_id)
        room = rooms.get(s.room_id) if s.room_id else None
        rows.append(
            {
                "id": s.id,
                "sensor_id": s.sensor_id,
                "sensor_type": s.sensor_type,
                "household_id": s.household_id,
                "household_name": household_names.get(s.household_id),
                "room_id": s.room_id,
                "room_name": room.name if room else None,
                "device_id": device.device_id if device else None,
                "device_name": device.name if device else None,
                "device_status": device.status if device else None,
                "status": s.status,
                "is_active": s.is_active,
                "last_reading_at": s.last_reading_at.isoformat() if s.last_reading_at else None,
            }
        )
    return {"count": len(rows), "sensors": rows}


@router.patch("/sensors/{sensor_pk}")
def host_update_sensor(sensor_pk: int, payload: SensorUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    sensor = db.get(EnergySensor, sensor_pk)
    if sensor is None:
        raise HTTPException(status_code=404, detail="Sensor not found")
    if payload.room_id is not None:
        room = db.get(Room, payload.room_id)
        if room is None or room.household_id != sensor.household_id:
            raise HTTPException(status_code=422, detail="Room does not belong to the sensor's household")
        sensor.room_id = room.id
    if payload.is_active is not None:
        sensor.is_active = payload.is_active
    if payload.sensor_type is not None:
        sensor.sensor_type = payload.sensor_type
    db.commit()
    audit(db, host.email, "sensor_updated", "sensor", sensor.id, f"room={sensor.room_id} active={sensor.is_active} type={sensor.sensor_type}", user=host, ip=client_ip(request))
    return {"message": "Sensor updated.", "sensor_id": sensor.sensor_id, "room_id": sensor.room_id, "is_active": sensor.is_active, "sensor_type": sensor.sensor_type}


# --------------------------------------------------------------------------- #
# Rooms
# --------------------------------------------------------------------------- #
@router.get("/rooms")
def host_rooms(household_id: int | None = None, host: User = Depends(require_host), db: Session = Depends(get_db)):
    query = db.query(Room)
    if household_id is not None:
        query = query.filter(Room.household_id == household_id)
    rooms = query.order_by(Room.household_id.asc(), Room.id.asc()).all()
    household_names = {h.id: h.name for h in db.query(Household).all()}
    devices = {d.room_id: d for d in db.query(ESP32Device).filter(ESP32Device.room_id.isnot(None)).all()}
    sensor_counts = dict(db.query(EnergySensor.room_id, func.count(EnergySensor.id)).filter(EnergySensor.room_id.isnot(None)).group_by(EnergySensor.room_id).all())
    return {
        "count": len(rooms),
        "rooms": [
            {
                "id": r.id,
                "household_id": r.household_id,
                "household_name": household_names.get(r.household_id),
                "name": r.name,
                "room_type": r.room_type,
                "occupancy_status": r.occupancy_status,
                "is_active": r.is_active,
                "device_id": devices[r.id].device_id if r.id in devices else None,
                "device_status": devices[r.id].status if r.id in devices else "missing",
                "sensors": int(sensor_counts.get(r.id, 0)),
            }
            for r in rooms
        ],
    }


@router.post("/rooms", status_code=201)
def host_create_room(payload: RoomCreate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    household = _get_household(db, payload.household_id)
    if db.query(Room).filter(Room.household_id == household.id, Room.name.ilike(payload.name.strip())).first() is not None:
        raise HTTPException(status_code=409, detail="This household already has a room with that name.")
    room = provisioning.add_room_with_node(db, household.id, payload.name, payload.room_type)
    audit(db, host.email, "room_created", "room", room.id, f"household={household.id} name={room.name}", user=host, ip=client_ip(request))
    return {"message": "Room added with an ESP32 node, PZEM, PIR and BLE receiver sensors.", "room_id": room.id, "household_id": household.id, "name": room.name}


@router.patch("/rooms/{room_id}")
def host_update_room(room_id: int, payload: RoomUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    room = db.get(Room, room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="Room not found")
    if payload.name is not None:
        clash = db.query(Room).filter(Room.household_id == room.household_id, Room.name.ilike(payload.name.strip()), Room.id != room.id).first()
        if clash is not None:
            raise HTTPException(status_code=409, detail="This household already has a room with that name.")
        room.name = payload.name.strip()
    if payload.room_type is not None:
        room.room_type = payload.room_type
    if payload.is_active is not None:
        room.is_active = payload.is_active
    db.commit()
    audit(db, host.email, "room_updated", "room", room.id, f"name={room.name} active={room.is_active}", user=host, ip=client_ip(request))
    return {"message": "Room updated.", "room": {"id": room.id, "name": room.name, "room_type": room.room_type, "is_active": room.is_active}}


# --------------------------------------------------------------------------- #
# Energy monitoring
# --------------------------------------------------------------------------- #
@router.get("/energy")
def host_energy(host: User = Depends(require_host), db: Session = Depends(get_db)):
    households = db.query(Household).order_by(Household.id.asc()).all()
    rows = []
    for household in households:
        hs = household.settings
        tariff = hs.tariff_rate if hs else settings.default_tariff
        power = analytics.current_power(db, household.id)
        now = utcnow()
        today = now.replace(hour=0, minute=0, second=0, microsecond=0)
        month_start = today.replace(day=1)
        today_kwh = analytics.total_kwh(db, household.id, today, now)
        month_kwh = analytics.total_kwh(db, household.id, month_start, now)
        forecast = forecast_payload(db, household)
        rows.append(
            {
                "household_id": household.id,
                "household_name": household.name,
                "is_demo": household.is_demo,
                "simulation_status": household.simulation_status,
                "current_power_w": power["household_power_w"],
                "main_power_w": power["main_power_w"],
                "rooms_power_w": power["rooms_power_w"],
                "voltage": power["voltage"],
                "today_kwh": round(today_kwh, 3),
                "month_kwh": round(month_kwh, 3),
                "today_cost": round(today_kwh * tariff, 2),
                "month_cost": round(month_kwh * tariff, 2),
                "currency": hs.currency if hs else "INR",
                "forecast_daily_kwh": forecast.get("daily", {}).get("predicted_kwh") if forecast.get("daily") else None,
                "forecast_monthly_cost": forecast.get("monthly", {}).get("predicted_cost") if forecast.get("monthly") else None,
                "last_sync_at": household.last_sync_at.isoformat() if household.last_sync_at else None,
                "last_reading_at": power["last_reading_at"],
            }
        )
    recent_main = (
        db.query(EnergyReading)
        .filter(EnergyReading.room_id.is_(None))
        .order_by(EnergyReading.ts.desc())
        .limit(40)
        .all()
    )
    household_names = {h.id: h.name for h in households}
    return {
        "totals": {
            "households": len(rows),
            "today_kwh": round(sum(r["today_kwh"] for r in rows), 3),
            "month_kwh": round(sum(r["month_kwh"] for r in rows), 3),
            "current_power_w": round(sum(r["current_power_w"] for r in rows), 1),
        },
        "households": rows,
        "recent_main_meter_readings": [
            {
                "id": r.id,
                "household_id": r.household_id,
                "household_name": household_names.get(r.household_id),
                "device_id": r.device_id,
                "ts": r.ts.isoformat(),
                "voltage": r.voltage,
                "current_a": r.current_a,
                "power_w": r.power_w,
                "energy_kwh": r.energy_kwh,
                "frequency": r.frequency,
                "power_factor": r.power_factor,
                "source": r.source,
                "is_demo": r.is_demo,
            }
            for r in recent_main
        ],
    }


# --------------------------------------------------------------------------- #
# Wastage, alerts, analytics
# --------------------------------------------------------------------------- #
@router.get("/wastage")
def host_wastage(
    household_id: int | None = None,
    status: str | None = None,
    range_key: str = Query("30d", alias="range"),
    host: User = Depends(require_host),
    db: Session = Depends(get_db),
):
    events = analytics.wastage_list(db, household_id, status=status, range_key=range_key, limit=300)
    total = db.query(func.count(WastageEvent.id)).filter(WastageEvent.status == "open").scalar() or 0
    by_severity = dict(db.query(WastageEvent.severity, func.count(WastageEvent.id)).group_by(WastageEvent.severity).all())
    by_trigger = dict(db.query(WastageEvent.trigger, func.count(WastageEvent.id)).group_by(WastageEvent.trigger).all())
    return {"open_count": int(total), "by_severity": {k: int(v) for k, v in by_severity.items()}, "by_trigger": {k: int(v) for k, v in by_trigger.items()}, "count": len(events), "events": events}


@router.patch("/wastage/{event_id}")
def host_update_wastage(event_id: int, payload: WastageStatusUpdate, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    event = db.get(WastageEvent, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="Wastage event not found")
    event.status = payload.status
    if payload.status in ("resolved", "dismissed"):
        event.resolved_at = utcnow()
        event.resolved_by = host.email
    else:
        event.resolved_at = None
        event.resolved_by = None
    db.commit()
    audit(db, host.email, "wastage_status_updated", "wastage_event", event.id, f"status={payload.status}", user=host, ip=client_ip(request))
    return {"message": f"Wastage event marked as {payload.status}.", "id": event.id, "status": event.status}


@router.get("/alerts")
def host_alerts(household_id: int | None = None, unread_only: bool = False, limit: int = Query(200, ge=1, le=500), host: User = Depends(require_host), db: Session = Depends(get_db)):
    query = db.query(Notification)
    if household_id is not None:
        query = query.filter(Notification.household_id == household_id)
    if unread_only:
        query = query.filter(Notification.is_read.is_(False))
    items = query.order_by(Notification.created_at.desc()).limit(limit).all()
    household_names = {h.id: h.name for h in db.query(Household).all()}
    room_names = {r.id: r.name for r in db.query(Room).all()}
    unread = db.query(func.count(Notification.id)).filter(Notification.is_read.is_(False)).scalar() or 0
    return {
        "unread_count": int(unread),
        "count": len(items),
        "alerts": [
            {
                "id": n.id,
                "household_id": n.household_id,
                "household_name": household_names.get(n.household_id),
                "room_id": n.room_id,
                "room_name": room_names.get(n.room_id) if n.room_id else None,
                "alert_type": n.alert_type,
                "severity": n.severity,
                "title": n.title,
                "message": n.message,
                "suggested_action": n.suggested_action,
                "is_read": n.is_read,
                "email_status": n.email_status,
                "email_error": n.email_error,
                "is_demo": n.is_demo,
                "created_at": n.created_at.isoformat(),
            }
            for n in items
        ],
    }


@router.patch("/alerts/{alert_id}/read")
def host_read_alert(alert_id: int, host: User = Depends(require_host), db: Session = Depends(get_db)):
    notification = db.get(Notification, alert_id)
    if notification is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    notification.is_read = True
    notification.read_at = utcnow()
    db.commit()
    return {"message": "Alert marked as read.", "id": notification.id}


@router.get("/analytics")
def host_analytics(host: User = Depends(require_host), db: Session = Depends(get_db)):
    households = db.query(Household).order_by(Household.id.asc()).all()
    per_household = []
    for household in households:
        hs = household.settings
        tariff = hs.tariff_rate if hs else settings.default_tariff
        forecast = forecast_payload(db, household)
        now = utcnow()
        month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        month_kwh = analytics.total_kwh(db, household.id, month_start, now)
        wastage_count = db.query(func.count(WastageEvent.id)).filter(WastageEvent.household_id == household.id, WastageEvent.detected_at >= now - timedelta(days=7)).scalar() or 0
        wastage_cost = db.query(func.coalesce(func.sum(WastageEvent.estimated_cost), 0.0)).filter(WastageEvent.household_id == household.id, WastageEvent.detected_at >= now - timedelta(days=7)).scalar() or 0.0
        rec_count = db.query(func.count(Recommendation.id)).filter(Recommendation.household_id == household.id, Recommendation.status == "active").scalar() or 0
        per_household.append(
            {
                "household_id": household.id,
                "household_name": household.name,
                "is_demo": household.is_demo,
                "month_kwh": round(month_kwh, 3),
                "month_cost": round(month_kwh * tariff, 2),
                "currency": hs.currency if hs else "INR",
                "forecast": forecast,
                "wastage_events_7d": int(wastage_count),
                "wastage_cost_7d": round(float(wastage_cost), 2),
                "active_recommendations": int(rec_count),
            }
        )
    models = db.query(ModelVersion).order_by(ModelVersion.trained_at.desc()).limit(12).all()
    return {
        "anomaly_model": anomaly_model_status(),
        "model_versions": [
            {
                "id": m.id,
                "name": m.name,
                "version": m.version,
                "model_type": m.model_type,
                "trained_at": m.trained_at.isoformat(),
                "rows": m.rows,
                "training_source": m.training_source,
                "metrics": m.metrics_json,
                "params": m.params_json,
                "is_active": m.is_active,
            }
            for m in models
        ],
        "trigger_counts": {str(k): int(v) for k, v in db.query(WastageEvent.trigger, func.count(WastageEvent.id)).group_by(WastageEvent.trigger).all()},
        "households": per_household,
        "notes": [
            "Isolation Forest outputs an anomaly percentile against its training distribution, not a probability of wastage.",
            "Forecast error metrics (MAE, RMSE, MAPE) come from a time-ordered holdout tail of each household's daily history.",
            "Model source is stated: historical_readings, household_daily_history or synthetic_baseline.",
        ],
    }


@router.post("/analytics/retrain")
def host_retrain(request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    anomaly_meta = train_anomaly_model(db, force=True)
    forecasts: list[dict[str, Any]] = []
    for household in db.query(Household).filter(Household.is_active.is_(True)).all():
        try:
            forecasts.append(forecast_household(db, household, force_retrain=True))
        except Exception as exc:  # noqa: BLE001
            db.rollback()
            forecasts.append({"household_id": household.id, "error": str(exc)[:200]})
    audit(db, host.email, "models_retrained", "ml", detail=f"anomaly_rows={anomaly_meta.get('rows')} households={len(forecasts)}", user=host, ip=client_ip(request))
    return {"message": "Models retrained.", "anomaly_model": anomaly_meta, "forecasts": forecasts}


# --------------------------------------------------------------------------- #
# Reports
# --------------------------------------------------------------------------- #
@router.get("/reports")
def host_reports(
    format: str = Query("csv", pattern="^(csv|pdf)$"),
    household_id: int | None = None,
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    request: Request = None,  # type: ignore[assignment]
    host: User = Depends(require_host),
    db: Session = Depends(get_db),
):
    if household_id is not None:
        households = [_get_household(db, household_id)]
    else:
        households = db.query(Household).order_by(Household.id.asc()).all()
    if not households:
        raise HTTPException(status_code=404, detail="No households to report on")
    audit(db, host.email, "report_exported", "host", detail=f"format={format} households={[h.id for h in households]}", user=host, ip=client_ip(request))
    suffix = f"household-{household_id}" if household_id else "all-households"
    if format == "csv":
        content = reporting.export_csv(db, households, range_key, date_from, date_to)
        return Response(content=content, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="energy-report-{suffix}.csv"'})
    content_bytes = reporting.export_pdf(db, households, range_key, date_from, date_to)
    return Response(content=content_bytes, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="energy-report-{suffix}.pdf"'})


# --------------------------------------------------------------------------- #
# Settings, audit, security, contact inbox
# --------------------------------------------------------------------------- #
@router.get("/settings")
def host_settings(host: User = Depends(require_host), db: Session = Depends(get_db), request: Request = None):  # type: ignore[assignment]
    return {
        "settings": system_settings.current(db),
        "env_defaults": system_settings.ENV_DEFAULTS,
        "public_config": settings.public_config(),
        "mqtt": mqtt_status(),
        "iot_ingest": {"api_key_configured": bool(settings.iot_api_key), "endpoints": ["/iot/energy-reading", "/iot/occupancy-event", "/iot/ble-event", "/iot/device-status"]},
        "security": {
            "password_hashing": "Argon2id",
            "access_token_minutes": settings.access_token_minutes,
            "refresh_token_days": settings.refresh_token_days,
            "otp_ttl_minutes": settings.otp_ttl_minutes,
            "otp_max_attempts": settings.otp_max_attempts,
            "otp_resend_seconds": settings.otp_resend_seconds,
            "login_max_attempts": settings.login_max_attempts,
            "login_lock_minutes": settings.login_lock_minutes,
            "host_login_max_attempts": settings.host_login_max_attempts,
            "host_email_configured": settings.host_email,  # shown only to the authenticated host
            "cookie_samesite": settings.cookie_samesite,
            "cookie_secure": settings.cookie_secure,
            "registration_enabled": settings.allow_registration,
        },
    }


@router.patch("/settings")
def host_update_settings(payload: HostSystemSettings, request: Request, host: User = Depends(require_host), db: Session = Depends(get_db)):
    updates = payload.model_dump(exclude_none=True)
    if payload.auto_start_simulation is False:
        # Existing running simulations keep running; only future household provisioning uses this flag.
        pass
    values = system_settings.update(db, updates, host.email)
    audit(db, host.email, "system_settings_updated", "system", detail=", ".join(f"{k}={v}" for k, v in updates.items()), user=host, ip=client_ip(request))
    return {"message": "System settings saved and applied.", "settings": values}


@router.get("/audit-logs")
def host_audit_logs(
    action: str | None = None,
    entity: str | None = None,
    limit: int = Query(150, ge=1, le=1000),
    host: User = Depends(require_host),
    db: Session = Depends(get_db),
):
    query = db.query(AuditLog).order_by(AuditLog.created_at.desc())
    if action:
        query = query.filter(AuditLog.action.ilike(f"%{action}%"))
    if entity:
        query = query.filter(AuditLog.entity == entity)
    rows = query.limit(limit).all()
    return {
        "count": len(rows),
        "logs": [
            {
                "id": a.id,
                "actor_email": a.actor_email,
                "actor_user_id": a.actor_user_id,
                "actor_role": a.actor_role,
                "action": a.action,
                "entity": a.entity,
                "entity_id": a.entity_id,
                "detail": a.detail,
                "ip": a.ip,
                "created_at": a.created_at.isoformat(),
            }
            for a in rows
        ],
    }


@router.get("/security")
def host_security(host: User = Depends(require_host), db: Session = Depends(get_db)):
    now = utcnow()
    sessions = db.query(UserSession).order_by(UserSession.created_at.desc()).limit(100).all()
    users = {u.id: u for u in db.query(User).all()}
    since = now - timedelta(hours=24)
    failed_logins = db.query(func.count(AuditLog.id)).filter(AuditLog.action == "login_failed", AuditLog.created_at >= since).scalar() or 0
    locked_accounts = db.query(User).filter(User.locked_until.isnot(None), User.locked_until > now).count()
    otp_rows = (
        db.query(OTPVerification.delivery_status, func.count(OTPVerification.id))
        .filter(OTPVerification.created_at >= since)
        .group_by(OTPVerification.delivery_status)
        .all()
    )
    return {
        "active_sessions": db.query(func.count(UserSession.id)).filter(UserSession.revoked_at.is_(None), UserSession.expires_at > now).scalar() or 0,
        "failed_logins_24h": int(failed_logins),
        "locked_accounts": int(locked_accounts),
        "otp_delivery_24h": {str(k): int(v) for k, v in otp_rows},
        "sessions": [
            {
                "id": s.id,
                "user_email": users[s.user_id].email if s.user_id in users else None,
                "role": user_role_name(users[s.user_id]) if s.user_id in users else None,
                "ip": s.ip,
                "user_agent": s.user_agent,
                "created_at": s.created_at.isoformat(),
                "expires_at": s.expires_at.isoformat(),
                "revoked_at": s.revoked_at.isoformat() if s.revoked_at else None,
                "active": s.revoked_at is None and s.expires_at > now,
            }
            for s in sessions
        ],
        "host_accounts": [u.email for u in db.query(User).all() if user_role_name(u) == "host"],
    }


@router.get("/contact-messages")
def host_contact_messages(host: User = Depends(require_host), db: Session = Depends(get_db)):
    rows = db.query(ContactMessage).order_by(ContactMessage.created_at.desc()).limit(100).all()
    return {
        "count": len(rows),
        "messages": [
            {"id": m.id, "name": m.name, "email": m.email, "subject": m.subject, "message": m.message, "is_read": m.is_read, "created_at": m.created_at.isoformat()}
            for m in rows
        ],
    }


@router.patch("/contact-messages/{message_id}/read")
def host_read_contact(message_id: int, host: User = Depends(require_host), db: Session = Depends(get_db)):
    message = db.get(ContactMessage, message_id)
    if message is None:
        raise HTTPException(status_code=404, detail="Message not found")
    message.is_read = True
    db.commit()
    return {"message": "Message marked as read.", "id": message.id}
