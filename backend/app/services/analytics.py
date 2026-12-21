"""Energy analytics: aggregation, attribution views, room cards and reports data.

All values are computed from stored readings/events with SQL aggregates. The
simulated rows are always flagged `is_demo` so demo data can be told apart from
real hardware data.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.ml.forecast import forecast_payload
from app.models import (
    BLEDetectionEvent,
    ESP32Device,
    EnergyAttribution,
    EnergyReading,
    EnergySensor,
    Household,
    HouseholdSettings,
    OccupancyEvent,
    Resident,
    Room,
    WastageEvent,
    Wearable,
    utcnow,
)
from app.services import occupancy, recommendations, wastage

RANGE_LABELS = {
    "today": "Today",
    "7d": "Last 7 days",
    "30d": "Last 30 days",
    "month": "This month",
    "custom": "Custom range",
}


# --------------------------------------------------------------------------- #
# Range handling
# --------------------------------------------------------------------------- #
def resolve_range(range_key: str | None, date_from: str | None = None, date_to: str | None = None, now: datetime | None = None) -> dict[str, Any]:
    now = now or utcnow()
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    key = (range_key or "today").strip().lower()
    if key not in RANGE_LABELS:
        key = "today"
    if key == "today":
        start, end = today, now
    elif key == "7d":
        start, end = today - timedelta(days=6), now
    elif key == "30d":
        start, end = today - timedelta(days=29), now
    elif key == "month":
        start, end = today.replace(day=1), now
    else:
        try:
            start = datetime.strptime((date_from or "").strip(), "%Y-%m-%d").replace(tzinfo=None)
            end_day = datetime.strptime((date_to or "").strip(), "%Y-%m-%d").replace(tzinfo=None) + timedelta(days=1) - timedelta(seconds=1)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Custom range needs date_from and date_to in YYYY-MM-DD format.") from exc
        if end_day < start:
            raise HTTPException(status_code=422, detail="date_to must be on or after date_from.")
        if (end_day - start).days > 366:
            raise HTTPException(status_code=422, detail="Custom range cannot exceed 366 days.")
        end = min(end_day, now) if end_day.date() >= now.date() else end_day
        if end < start:
            raise HTTPException(status_code=422, detail="The selected range is in the future.")
    length = end - start
    prev_end = start
    prev_start = start - length
    return {
        "key": key,
        "label": RANGE_LABELS[key],
        "start": start,
        "end": end,
        "prev_start": prev_start,
        "prev_end": prev_end,
        "hours": max(length.total_seconds() / 3600.0, 1e-6),
        "days": max(length.total_seconds() / 86400.0, 1e-6),
        "date_from": start.date().isoformat(),
        "date_to": end.date().isoformat(),
    }


# --------------------------------------------------------------------------- #
# SQL aggregation helpers
# --------------------------------------------------------------------------- #
def _sum_kwh(db: Session, household_id: int, start: datetime, end: datetime, room_id: int | None = None, *, main_only: bool = False) -> float:
    query = db.query(func.coalesce(func.sum(EnergyReading.energy_kwh), 0.0)).filter(
        EnergyReading.household_id == household_id,
        EnergyReading.ts >= start,
        EnergyReading.ts <= end,
    )
    if main_only:
        query = query.filter(EnergyReading.room_id.is_(None))
    elif room_id is not None:
        query = query.filter(EnergyReading.room_id == room_id)
    else:
        query = query.filter(EnergyReading.room_id.isnot(None))
    return float(query.scalar() or 0.0)


def total_kwh(db: Session, household_id: int, start: datetime, end: datetime) -> float:
    """Room-level monitored energy; falls back to main meter when no room meters exist."""
    rooms = _sum_kwh(db, household_id, start, end)
    if rooms > 0:
        return rooms
    return _sum_kwh(db, household_id, start, end, main_only=True)


def main_kwh(db: Session, household_id: int, start: datetime, end: datetime) -> float:
    return _sum_kwh(db, household_id, start, end, main_only=True)


def hourly_peak(db: Session, household_id: int, start: datetime, end: datetime) -> dict[str, Any] | None:
    latest = (
        db.query(EnergyReading.ts, EnergyReading.power_w)
        .filter(
            EnergyReading.household_id == household_id,
            EnergyReading.room_id.isnot(None),
            EnergyReading.ts >= start,
            EnergyReading.ts <= end,
        )
        .order_by(EnergyReading.power_w.desc())
        .first()
    )
    if latest is None:
        return None
    return {"ts": latest[0].isoformat(), "power_w": float(latest[1])}


def daily_series(db: Session, household_id: int, start: datetime, end: datetime, *, include_main: bool = False) -> list[dict[str, Any]]:
    day = func.date(EnergyReading.ts)

    def grouped(main_only: bool) -> dict[str, float]:
        q = db.query(day.label("d"), func.sum(EnergyReading.energy_kwh)).filter(
            EnergyReading.household_id == household_id,
            EnergyReading.ts >= start,
            EnergyReading.ts <= end,
        )
        q = q.filter(EnergyReading.room_id.is_(None)) if main_only else q.filter(EnergyReading.room_id.isnot(None))
        return {str(d)[:10]: float(k or 0.0) for d, k in q.group_by(day).all()}

    rooms = grouped(False)
    mains = grouped(True) if include_main else {}
    if not rooms and mains:
        rooms = mains
    first = start.date()
    last = end.date()
    out: list[dict[str, Any]] = []
    cursor = first
    while cursor <= last:
        key = cursor.isoformat()
        out.append(
            {
                "date": key,
                "kwh": round(rooms.get(key, 0.0), 4),
                "main_kwh": round(mains.get(key, 0.0), 4) if include_main else None,
            }
        )
        cursor += timedelta(days=1)
    return out


def hourly_profile(db: Session, household_id: int, start: datetime, end: datetime) -> list[dict[str, Any]]:
    dialect = db.bind.dialect.name if db.bind is not None else "sqlite"
    if dialect == "postgresql":
        bucket = func.to_char(func.date_trunc("hour", EnergyReading.ts), "YYYY-MM-DD HH24:00")
    else:
        bucket = func.strftime("%Y-%m-%d %H:00", EnergyReading.ts)
    rows = (
        db.query(bucket.label("b"), func.avg(EnergyReading.power_w), func.sum(EnergyReading.energy_kwh))
        .filter(
            EnergyReading.household_id == household_id,
            EnergyReading.room_id.isnot(None),
            EnergyReading.ts >= start,
            EnergyReading.ts <= end,
        )
        .group_by(bucket)
        .order_by(bucket.asc())
        .limit(400)
        .all()
    )
    return [{"hour": str(b), "avg_power_w": round(float(p or 0.0), 1), "kwh": round(float(k or 0.0), 4)} for b, p, k in rows]


def current_power(db: Session, household_id: int, window_seconds: int = 150) -> dict[str, Any]:
    since = utcnow() - timedelta(seconds=window_seconds)
    rows = (
        db.query(EnergyReading.room_id, EnergyReading.power_w, EnergyReading.ts, EnergyReading.voltage)
        .filter(EnergyReading.household_id == household_id, EnergyReading.ts >= since)
        .order_by(EnergyReading.ts.desc())
        .limit(300)
        .all()
    )
    main: tuple[float, datetime, float] | None = None
    rooms: dict[int, tuple[float, datetime, float]] = {}
    for room_id, power, ts, voltage in rows:
        if room_id is None:
            if main is None:
                main = (float(power), ts, float(voltage))
        elif room_id not in rooms:
            rooms[room_id] = (float(power), ts, float(voltage))
    rooms_sum = round(sum(v[0] for v in rooms.values()), 1)
    main_power = round(main[0], 1) if main else None
    last_ts = max([v[1] for v in rooms.values()] + ([main[1]] if main else []), default=None)
    return {
        "household_power_w": main_power if main_power is not None else rooms_sum,
        "main_power_w": main_power,
        "rooms_power_w": rooms_sum,
        "main_available": main is not None,
        "voltage": round((main[2] if main else next(iter(rooms.values()))[2] if rooms else 0.0), 1),
        "last_reading_at": last_ts.isoformat() if last_ts else None,
        "rooms_reported": len(rooms),
    }


# --------------------------------------------------------------------------- #
# Room cards
# --------------------------------------------------------------------------- #
def _wastage_color(room: Room, device: ESP32Device | None, open_events: list[WastageEvent], fresh_reading: bool) -> tuple[str, WastageEvent | None]:
    device_ok = bool(device and device.is_active and device.status == "online" and fresh_reading)
    latest_open = open_events[0] if open_events else None
    if not device_ok:
        return "offline", latest_open
    if latest_open is not None and latest_open.status == "open":
        return "wastage", latest_open
    if latest_open is not None and (utcnow() - latest_open.detected_at) <= timedelta(hours=24):
        return "unusual", latest_open
    return "normal", latest_open


def room_cards(db: Session, household: Household) -> list[dict[str, Any]]:
    hs = household.settings or db.query(HouseholdSettings).filter(HouseholdSettings.household_id == household.id).first()
    if hs is None:
        raise HTTPException(status_code=500, detail="Household settings missing")
    occupancy.refresh_household_occupancy(db, household.id, hs, commit=True)
    now = utcnow()
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = today.replace(day=1)
    power_state = current_power(db, household.id)
    fresh_since = now - timedelta(seconds=150)
    presence = occupancy.ble_presence(db, household.id, hs.ble_presence_ttl_seconds)

    rooms = db.query(Room).filter(Room.household_id == household.id, Room.is_active.is_(True)).order_by(Room.id).all()
    devices = {d.room_id: d for d in db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.room_id.isnot(None)).all()}
    sensors_by_room: dict[int | None, list[EnergySensor]] = {}
    for s in db.query(EnergySensor).filter(EnergySensor.household_id == household.id).all():
        sensors_by_room.setdefault(s.room_id, []).append(s)

    day = func.date(EnergyReading.ts)
    today_rows = dict(
        db.query(EnergyReading.room_id, func.sum(EnergyReading.energy_kwh))
        .filter(EnergyReading.household_id == household.id, EnergyReading.room_id.isnot(None), day == today.date())
        .group_by(EnergyReading.room_id)
        .all()
    )
    month_rows = dict(
        db.query(EnergyReading.room_id, func.sum(EnergyReading.energy_kwh))
        .filter(EnergyReading.household_id == household.id, EnergyReading.room_id.isnot(None), EnergyReading.ts >= month_start)
        .group_by(EnergyReading.room_id)
        .all()
    )
    recent_rows = (
        db.query(EnergyReading.room_id, EnergyReading.power_w, EnergyReading.ts, EnergyReading.voltage, EnergyReading.current_a, EnergyReading.is_demo)
        .filter(EnergyReading.household_id == household.id, EnergyReading.room_id.isnot(None), EnergyReading.ts >= fresh_since)
        .order_by(EnergyReading.ts.desc())
        .limit(300)
        .all()
    )
    latest_by_room: dict[int, tuple[float, datetime, float, float, bool]] = {}
    for room_id, power, ts, voltage, current, is_demo in recent_rows:
        if room_id not in latest_by_room:
            latest_by_room[room_id] = (float(power), ts, float(voltage), float(current), bool(is_demo))

    open_events_all = (
        db.query(WastageEvent)
        .filter(WastageEvent.household_id == household.id, WastageEvent.status.in_(["open", "acknowledged"]))
        .order_by(WastageEvent.detected_at.desc())
        .all()
    )
    events_by_room: dict[int, list[WastageEvent]] = {}
    for ev in open_events_all:
        events_by_room.setdefault(ev.room_id, []).append(ev)

    cards: list[dict[str, Any]] = []
    for room in rooms:
        device = devices.get(room.id)
        latest = latest_by_room.get(room.id)
        fresh = latest is not None
        color, latest_event = _wastage_color(room, device, events_by_room.get(room.id, []), fresh)
        residents_here = sorted(
            [p for p in presence.values() if p["room_id"] == room.id],
            key=lambda p: p["rssi"],
            reverse=True,
        )
        people = []
        for p in residents_here:
            res = db.get(Resident, p["resident_id"])
            if res is not None:
                people.append({"resident_id": res.id, "full_name": res.full_name, "wearable_id": p["wearable_id"], "rssi": p["rssi"], "last_detected_at": p["last_detected_at"].isoformat()})
        sensors = sensors_by_room.get(room.id, [])
        room_demo = bool(latest[4]) if latest else bool(household.is_demo)
        cards.append(
            {
                "id": room.id,
                "name": room.name,
                "room_type": room.room_type,
                "occupancy_status": room.occupancy_status,
                "occupancy_changed_at": room.occupancy_changed_at.isoformat() if room.occupancy_changed_at else None,
                "last_motion_at": room.last_motion_at.isoformat() if room.last_motion_at else None,
                "current_power_w": round(latest[0], 1) if latest else None,
                "voltage": round(latest[2], 1) if latest else None,
                "current_a": round(latest[3], 2) if latest else None,
                "today_kwh": round(float(today_rows.get(room.id) or 0.0), 3),
                "month_kwh": round(float(month_rows.get(room.id) or 0.0), 3),
                "resident_count": len(people),
                "residents": people,
                "sensors": [{"sensor_id": s.sensor_id, "sensor_type": s.sensor_type, "status": s.status, "last_reading_at": s.last_reading_at.isoformat() if s.last_reading_at else None} for s in sensors],
                "device_status": device.status if device else "missing",
                "device_id": device.device_id if device else None,
                "last_reading_at": latest[1].isoformat() if latest else None,
                "wastage_status": color,
                "wastage_event_id": latest_event.id if latest_event else None,
                "wastage_reason": latest_event.detection_reason if latest_event else None,
                "threshold_w": round(wastage.effective_threshold(room, hs), 1),
                "is_demo": room_demo,
            }
        )
    return cards


# --------------------------------------------------------------------------- #
# Resident views
# --------------------------------------------------------------------------- #
def _attribution_daily(db: Session, resident_id: int, start: datetime, end: datetime) -> dict[str, float]:
    day = func.date(EnergyAttribution.ts)
    rows = (
        db.query(day.label("d"), func.sum(EnergyAttribution.energy_kwh))
        .filter(EnergyAttribution.resident_id == resident_id, EnergyAttribution.ts >= start, EnergyAttribution.ts <= end)
        .group_by(day)
        .all()
    )
    return {str(d)[:10]: float(k or 0.0) for d, k in rows}


def resident_energy(db: Session, user, range_key: str | None, date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
    household = db.get(Household, user.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    resident = db.query(Resident).filter(Resident.user_id == user.id).first()
    hs = household.settings
    tariff = hs.tariff_rate if hs else 7.5
    rng = resolve_range(range_key, date_from, date_to)
    now = utcnow()
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = today.replace(day=1)
    week_start = today - timedelta(days=6)
    if resident is None:
        return {"resident": None, "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()}, "message": "No resident profile is linked to this account yet."}

    def attr_sum(start: datetime, end: datetime) -> float:
        return float(
            db.query(func.coalesce(func.sum(EnergyAttribution.energy_kwh), 0.0))
            .filter(EnergyAttribution.resident_id == resident.id, EnergyAttribution.ts >= start, EnergyAttribution.ts <= end)
            .scalar()
            or 0.0
        )

    period_kwh = attr_sum(rng["start"], rng["end"])
    prev_kwh = attr_sum(rng["prev_start"], rng["prev_end"])
    daily_map = _attribution_daily(db, resident.id, rng["start"], rng["end"])
    series = []
    cursor = rng["start"].date()
    while cursor <= rng["end"].date():
        key = cursor.isoformat()
        val = daily_map.get(key, 0.0)
        series.append({"date": key, "kwh": round(val, 4), "cost": round(val * tariff, 2)})
        cursor += timedelta(days=1)

    by_room_rows = (
        db.query(EnergyAttribution.room_id, EnergyAttribution.attribution_type, func.sum(EnergyAttribution.energy_kwh))
        .filter(EnergyAttribution.resident_id == resident.id, EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .group_by(EnergyAttribution.room_id, EnergyAttribution.attribution_type)
        .all()
    )
    room_totals: dict[int, dict[str, float]] = {}
    for room_id, kind, kwh in by_room_rows:
        entry = room_totals.setdefault(room_id, {"individual_kwh": 0.0, "shared_kwh": 0.0})
        entry["individual_kwh" if kind == "individual" else "shared_kwh"] += float(kwh or 0.0)
    rooms = {r.id: r.name for r in db.query(Room).filter(Room.household_id == household.id).all()}
    by_room = [
        {
            "room_id": room_id,
            "room_name": rooms.get(room_id, "Unknown"),
            "individual_kwh": round(v["individual_kwh"], 4),
            "shared_kwh": round(v["shared_kwh"], 4),
            "total_kwh": round(v["individual_kwh"] + v["shared_kwh"], 4),
            "cost": round((v["individual_kwh"] + v["shared_kwh"]) * tariff, 2),
        }
        for room_id, v in room_totals.items()
    ]
    by_room.sort(key=lambda r: r["total_kwh"], reverse=True)

    kind_rows = dict(
        db.query(EnergyAttribution.attribution_type, func.sum(EnergyAttribution.energy_kwh))
        .filter(EnergyAttribution.resident_id == resident.id, EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .group_by(EnergyAttribution.attribution_type)
        .all()
    )
    individual_kwh = float(kind_rows.get("individual", 0.0) or 0.0)
    shared_kwh = float(kind_rows.get("shared", 0.0) or 0.0)

    wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first()
    loc = occupancy.resident_location(db, resident.id, hs.ble_presence_ttl_seconds if hs else None)
    current_room = db.get(Room, loc["room_id"]) if loc else None

    # Unassigned / shared context for the same period (honest denominator).
    household_rooms_kwh = _sum_kwh(db, household.id, rng["start"], rng["end"])
    attributed_total = float(
        db.query(func.coalesce(func.sum(EnergyAttribution.energy_kwh), 0.0))
        .filter(EnergyAttribution.household_id == household.id, EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .scalar()
        or 0.0
    )
    if prev_kwh > 0:
        change_pct = round((period_kwh - prev_kwh) / prev_kwh * 100.0, 1)
    else:
        change_pct = None

    return {
        "resident": {
            "id": resident.id,
            "full_name": resident.full_name,
            "email": resident.email,
            "mobile": resident.mobile,
            "household_id": household.id,
            "wearable_id": wearable.wearable_id if wearable else None,
            "wearable_status": wearable.status if wearable else "unassigned",
            "wearable_battery_pct": wearable.battery_pct if wearable else None,
            "last_detected_at": wearable.last_detected_at.isoformat() if wearable and wearable.last_detected_at else None,
            "current_room_id": current_room.id if current_room else None,
            "current_room_name": current_room.name if current_room else None,
            "current_room_rssi": loc["rssi"] if loc else None,
            "presence_note": (
                "Room location is estimated from BLE signal strength (RSSI) and is approximate, not centimetre-accurate."
            ),
        },
        "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()},
        "period_kwh": round(period_kwh, 4),
        "period_cost": round(period_kwh * tariff, 2),
        "previous_period_kwh": round(prev_kwh, 4),
        "change_pct": change_pct,
        "individual_kwh": round(individual_kwh, 4),
        "shared_kwh": round(shared_kwh, 4),
        "today_kwh": round(attr_sum(today, now), 4),
        "week_kwh": round(attr_sum(week_start, now), 4),
        "month_kwh": round(attr_sum(month_start, now), 4),
        "month_cost": round(attr_sum(month_start, now) * tariff, 2),
        "series": series,
        "by_room": by_room,
        "household_rooms_kwh": round(household_rooms_kwh, 4),
        "household_attributed_kwh": round(attributed_total, 4),
        "household_unassigned_kwh": round(max(household_rooms_kwh - attributed_total, 0.0), 4),
        "attribution_method": (
            "Energy is attributed only when a resident's wearable is identified in the room by a BLE receiver. "
            "One resident in a room = individual attribution. Two or more residents = equal shared split. "
            "No identified resident = unassigned (not attributed to anyone)."
        ),
        "tariff_rate": tariff,
        "currency": hs.currency if hs else "INR",
    }


# --------------------------------------------------------------------------- #
# Household views
# --------------------------------------------------------------------------- #
def household_energy(db: Session, household: Household, range_key: str | None, date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
    hs = household.settings
    tariff = hs.tariff_rate if hs else 7.5
    rng = resolve_range(range_key, date_from, date_to)
    now = utcnow()
    month_start = now.replace(day=1, minute=0, second=0, microsecond=0).replace(hour=0, day=1)

    main_total = main_kwh(db, household.id, rng["start"], rng["end"])
    rooms_total = _sum_kwh(db, household.id, rng["start"], rng["end"])
    difference = main_total - rooms_total if main_total > 0 else 0.0
    difference_pct = round(difference / main_total * 100.0, 2) if main_total > 0 else None

    day = func.date(EnergyReading.ts)
    room_day_rows = (
        db.query(EnergyReading.room_id, func.sum(EnergyReading.energy_kwh))
        .filter(EnergyReading.household_id == household.id, EnergyReading.room_id.isnot(None), EnergyReading.ts >= rng["start"], EnergyReading.ts <= rng["end"])
        .group_by(EnergyReading.room_id)
        .all()
    )
    rooms = {r.id: r for r in db.query(Room).filter(Room.household_id == household.id).all()}
    room_breakdown = [
        {"room_id": rid, "room_name": rooms[rid].name if rid in rooms else "Unknown", "kwh": round(float(k or 0.0), 4), "cost": round(float(k or 0.0) * tariff, 2), "share_pct": round(float(k or 0.0) / rooms_total * 100.0, 1) if rooms_total > 0 else 0.0}
        for rid, k in room_day_rows
    ]
    room_breakdown.sort(key=lambda r: r["kwh"], reverse=True)

    individual = float(
        db.query(func.coalesce(func.sum(EnergyAttribution.energy_kwh), 0.0))
        .filter(EnergyAttribution.household_id == household.id, EnergyAttribution.attribution_type == "individual", EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .scalar()
        or 0.0
    )
    shared = float(
        db.query(func.coalesce(func.sum(EnergyAttribution.energy_kwh), 0.0))
        .filter(EnergyAttribution.household_id == household.id, EnergyAttribution.attribution_type == "shared", EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .scalar()
        or 0.0
    )
    attributed = individual + shared
    unassigned = max(rooms_total - attributed, 0.0)

    series = daily_series(db, household.id, rng["start"], rng["end"], include_main=True)
    for point in series:
        point["cost"] = round(point["kwh"] * tariff, 2)

    month_rooms = _sum_kwh(db, household.id, month_start, now)
    month_main = main_kwh(db, household.id, month_start, now)
    forecast = forecast_payload(db, household)

    return {
        "household": {"id": household.id, "name": household.name, "address": household.address, "is_demo": household.is_demo, "created_at": household.created_at.isoformat()},
        "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()},
        "tariff_rate": tariff,
        "currency": hs.currency if hs else "INR",
        "monthly_budget": hs.monthly_budget if hs else 0.0,
        "main_meter_kwh": round(main_total, 4),
        "rooms_total_kwh": round(rooms_total, 4),
        "difference_kwh": round(difference, 4),
        "difference_pct": difference_pct,
        "difference_note": (
            "Difference = main EB meter minus the sum of room-level monitors. It can come from wiring losses, "
            "unmonitored circuits, meter accuracy or rooms without a sensor. It is shown, not hidden."
        ),
        "individual_attributed_kwh": round(individual, 4),
        "shared_attributed_kwh": round(shared, 4),
        "unassigned_kwh": round(unassigned, 4),
        "attributed_kwh": round(attributed, 4),
        "period_cost": round(rooms_total * tariff, 2),
        "main_period_cost": round(main_total * tariff, 2),
        "month_kwh": round(month_rooms if month_rooms > 0 else month_main, 3),
        "month_main_kwh": round(month_main, 3),
        "month_cost": round((month_rooms if month_rooms > 0 else month_main) * tariff, 2),
        "estimated_bill": round(max((month_rooms if month_rooms > 0 else month_main) * tariff, 0.0), 2),
        "forecast": forecast,
        "room_breakdown": room_breakdown,
        "series": series,
        "current": current_power(db, household.id),
        "last_sync_at": household.last_sync_at.isoformat() if household.last_sync_at else None,
        "is_demo_data": household.is_demo,
        "measurement_sources": [
            {"source": "hardware", "label": "Real ESP32 / MQTT readings"},
            {"source": "simulation", "label": "DEMO DATA (simulation mode)"},
        ],
    }


def resident_comparison(db: Session, household: Household, start: datetime, end: datetime) -> list[dict[str, Any]]:
    residents = db.query(Resident).filter(Resident.household_id == household.id, Resident.is_active.is_(True)).all()
    rows = (
        db.query(EnergyAttribution.resident_id, func.sum(EnergyAttribution.energy_kwh))
        .filter(EnergyAttribution.household_id == household.id, EnergyAttribution.ts >= start, EnergyAttribution.ts <= end)
        .group_by(EnergyAttribution.resident_id)
        .all()
    )
    totals = {rid: float(k or 0.0) for rid, k in rows}
    tariff = household.settings.tariff_rate if household.settings else 7.5
    return [
        {
            "resident_id": r.id,
            "full_name": r.full_name,
            "kwh": round(totals.get(r.id, 0.0), 4),
            "cost": round(totals.get(r.id, 0.0) * tariff, 2),
            "has_account": r.user_id is not None,
        }
        for r in residents
    ]


# --------------------------------------------------------------------------- #
# Overview
# --------------------------------------------------------------------------- #
def overview(db: Session, household: Household, range_key: str | None = None, date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
    hs = household.settings
    if hs is None:
        raise HTTPException(status_code=500, detail="Household settings missing")
    tariff = float(hs.tariff_rate)
    rng = resolve_range(range_key, date_from, date_to)
    now = utcnow()
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = today_start.replace(day=1)

    period_kwh = total_kwh(db, household.id, rng["start"], rng["end"])
    today_kwh = total_kwh(db, household.id, today_start, now)
    month_kwh = total_kwh(db, household.id, month_start, now)

    baseline_start = rng["start"] - timedelta(days=30)
    baseline_kwh = total_kwh(db, household.id, baseline_start, rng["start"])
    baseline_daily = baseline_kwh / 30.0 if baseline_kwh > 0 else 0.0
    expected = baseline_daily * rng["days"]
    saved_kwh = max(expected - period_kwh, 0.0)
    saved_cost = saved_kwh * tariff

    cards = room_cards(db, household)
    active_rooms = sum(1 for c in cards if c["wastage_status"] != "offline")
    devices = db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.is_active.is_(True)).all()
    connected_devices = sum(1 for d in devices if d.status == "online")
    open_wastage = db.query(WastageEvent).filter(WastageEvent.household_id == household.id, WastageEvent.status == "open").count()
    from app.models import Notification

    unread_alerts = (
        db.query(func.count(Notification.id))
        .filter(Notification.household_id == household.id, Notification.is_read.is_(False), Notification.severity.in_(["high", "critical", "warning"]))
        .scalar()
        or 0
    )
    active_warnings = open_wastage + int(unread_alerts)

    series = daily_series(db, household.id, rng["start"], rng["end"])
    for point in series:
        point["cost"] = round(point["kwh"] * tariff, 2)

    forecast = forecast_payload(db, household)
    current = current_power(db, household.id)
    latest_demo = bool(household.is_demo)
    if series and any(p["kwh"] > 0 for p in series):
        # Check whether the range contains simulation rows.
        sim_count = (
            db.query(func.count(EnergyReading.id))
            .filter(EnergyReading.household_id == household.id, EnergyReading.ts >= rng["start"], EnergyReading.ts <= rng["end"], EnergyReading.is_demo.is_(True))
            .scalar()
            or 0
        )
        latest_demo = sim_count > 0

    return {
        "household": {"id": household.id, "name": household.name, "address": household.address, "is_demo": household.is_demo},
        "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()},
        "currency": hs.currency,
        "tariff_rate": tariff,
        "current_power_w": current["household_power_w"],
        "current_power": current,
        "today_kwh": round(today_kwh, 4),
        "today_cost": round(today_kwh * tariff, 2),
        "period_kwh": round(period_kwh, 4),
        "period_cost": round(period_kwh * tariff, 2),
        "month_kwh": round(month_kwh, 4),
        "month_cost": round(month_kwh * tariff, 2),
        "estimated_monthly_bill": round(month_kwh * tariff, 2),
        "monthly_budget": hs.monthly_budget,
        "energy_saved_kwh": round(saved_kwh, 4),
        "energy_saved_cost": round(saved_cost, 2),
        "energy_saved_note": "Estimated against your previous 30-day daily average. Not a guaranteed saving.",
        "baseline_daily_kwh": round(baseline_daily, 4),
        "active_rooms": active_rooms,
        "rooms_total": len(cards),
        "connected_devices": connected_devices,
        "devices_total": len(devices),
        "active_warnings": int(active_warnings),
        "open_wastage_events": int(open_wastage),
        "series": series,
        "rooms": cards,
        "forecast": forecast,
        "simulation_status": household.simulation_status,
        "data_contains_demo": latest_demo,
        "last_sync_at": household.last_sync_at.isoformat() if household.last_sync_at else None,
    }


def room_detail(db: Session, household: Household, room: Room, range_key: str | None, date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
    hs = household.settings
    tariff = float(hs.tariff_rate) if hs else 7.5
    rng = resolve_range(range_key, date_from, date_to)
    cards = room_cards(db, household)
    card = next((c for c in cards if c["id"] == room.id), None)

    day = func.date(EnergyReading.ts)
    rows = dict(
        db.query(day.label("d"), func.sum(EnergyReading.energy_kwh))
        .filter(EnergyReading.household_id == household.id, EnergyReading.room_id == room.id, EnergyReading.ts >= rng["start"], EnergyReading.ts <= rng["end"])
        .group_by(day)
        .all()
    )
    series = []
    cursor = rng["start"].date()
    while cursor <= rng["end"].date():
        key = cursor.isoformat()
        val = float(rows.get(key, 0.0))
        series.append({"date": key, "kwh": round(val, 4), "cost": round(val * tariff, 2)})
        cursor += timedelta(days=1)

    occupancy_events = (
        db.query(OccupancyEvent)
        .filter(OccupancyEvent.room_id == room.id)
        .order_by(OccupancyEvent.ts.desc())
        .limit(25)
        .all()
    )
    presence = occupancy.ble_presence(db, household.id, hs.ble_presence_ttl_seconds if hs else None)
    name_by_resident = {r.id: r.full_name for r in db.query(Resident).filter(Resident.household_id == household.id).all()}
    ble_events = (
        db.query(BLEDetectionEvent)
        .filter(BLEDetectionEvent.room_id == room.id)
        .order_by(BLEDetectionEvent.ts.desc())
        .limit(25)
        .all()
    )
    wastage_events = (
        db.query(WastageEvent)
        .filter(WastageEvent.room_id == room.id)
        .order_by(WastageEvent.detected_at.desc())
        .limit(15)
        .all()
    )
    sensors = db.query(EnergySensor).filter(EnergySensor.room_id == room.id).all()
    favourites = [p for p in presence.values() if p["room_id"] == room.id]

    return {
        "room": card,
        "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()},
        "tariff_rate": tariff,
        "currency": hs.currency if hs else "INR",
        "series": series,
        "occupancy_events": [
            {"id": e.id, "state": e.state, "ts": e.ts.isoformat(), "device_id": e.device_id, "sensor_id": e.sensor_id, "source": e.source, "is_demo": e.is_demo}
            for e in occupancy_events
        ],
        "ble_events": [
            {
                "id": e.id,
                "wearable_id": e.wearable_id,
                "resident_id": e.resident_id,
                "resident_name": name_by_resident.get(e.resident_id) if e.resident_id else None,
                "identified": e.resident_id is not None,
                "rssi": e.rssi,
                "ts": e.ts.isoformat(),
                "receiver_device_id": e.receiver_device_id,
                "is_demo": e.is_demo,
            }
            for e in ble_events
        ],
        "identified_residents": [
            {"resident_id": p["resident_id"], "full_name": name_by_resident.get(p["resident_id"], "Unknown"), "wearable_id": p["wearable_id"], "rssi": p["rssi"], "last_detected_at": p["last_detected_at"].isoformat()}
            for p in favourites
        ],
        "wastage_events": [
            {
                "id": e.id,
                "detected_at": e.detected_at.isoformat(),
                "power_w": e.power_w,
                "duration_seconds": e.duration_seconds,
                "occupancy_status": e.occupancy_status,
                "detection_reason": e.detection_reason,
                "trigger": e.trigger,
                "severity": e.severity,
                "status": e.status,
                "recommended_action": e.recommended_action,
                "estimated_wasted_kwh": e.estimated_wasted_kwh,
                "estimated_cost": e.estimated_cost,
                "anomaly_score": e.anomaly_score,
                "is_demo": e.is_demo,
            }
            for e in wastage_events
        ],
        "sensors": [
            {"sensor_id": s.sensor_id, "sensor_type": s.sensor_type, "status": s.status, "last_reading_at": s.last_reading_at.isoformat() if s.last_reading_at else None, "is_active": s.is_active}
            for s in sensors
        ],
    }


# --------------------------------------------------------------------------- #
# Analytics bundle
# --------------------------------------------------------------------------- #
def _bucket(series: list[dict[str, Any]], mode: str) -> list[dict[str, Any]]:
    buckets: dict[str, float] = {}
    for point in series:
        d = date.fromisoformat(point["date"])
        if mode == "week":
            iso = d.isocalendar()
            key = f"{iso.year}-W{iso.week:02d}"
        elif mode == "month":
            key = d.strftime("%Y-%m")
        else:
            key = point["date"]
        buckets[key] = buckets.get(key, 0.0) + point["kwh"]
    return [{"period": k, "kwh": round(v, 4)} for k, v in buckets.items()]


def analytics_bundle(db: Session, household: Household, range_key: str | None = None, date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
    hs = household.settings
    tariff = float(hs.tariff_rate) if hs else 7.5
    rng = resolve_range(range_key, date_from, date_to)
    now = utcnow()

    series = daily_series(db, household.id, rng["start"], rng["end"], include_main=True)
    for p in series:
        p["cost"] = round(p["kwh"] * tariff, 2)
    room_cards_data = room_cards(db, household)
    total = sum(p["kwh"] for p in series)
    room_comparison = [
        {"room_id": c["id"], "room_name": c["name"], "kwh": c["today_kwh"] if rng["key"] == "today" else round(_sum_kwh(db, household.id, rng["start"], rng["end"], c["id"]), 4)}
        for c in room_cards_data
    ]
    for item in room_comparison:
        room_kwh = round(_sum_kwh(db, household.id, rng["start"], rng["end"], item["room_id"]), 4)
        item["kwh"] = room_kwh
        item["cost"] = round(room_kwh * tariff, 2)
        item["share_pct"] = round(room_kwh / total * 100.0, 1) if total > 0 else 0.0

    # Attribution comparison
    individual = float(
        db.query(func.coalesce(func.sum(EnergyAttribution.energy_kwh), 0.0))
        .filter(EnergyAttribution.household_id == household.id, EnergyAttribution.attribution_type == "individual", EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .scalar()
        or 0.0
    )
    shared = float(
        db.query(func.coalesce(func.sum(EnergyAttribution.energy_kwh), 0.0))
        .filter(EnergyAttribution.household_id == household.id, EnergyAttribution.attribution_type == "shared", EnergyAttribution.ts >= rng["start"], EnergyAttribution.ts <= rng["end"])
        .scalar()
        or 0.0
    )
    unassigned = max(total - individual - shared, 0.0)
    residents = resident_comparison(db, household, rng["start"], rng["end"])
    distribution = [{"name": item["room_name"], "kwh": item["kwh"]} for item in room_comparison if item["kwh"] > 0]
    distribution.append({"name": "Unassigned / shared baseline", "kwh": round(unassigned + shared, 4)})

    # Predicted vs actual (last 14 days actual + next 7 days forecast)
    history_days = daily_series(db, household.id, (now - timedelta(days=13)).replace(hour=0, minute=0, second=0, microsecond=0), now)
    forecast = forecast_payload(db, household)
    forecast_points = forecast.get("next_7_days", [])
    last_actual = next((p["kwh"] for p in reversed(history_days) if p["kwh"] > 0), None)

    # Wastage over time
    wday = func.date(WastageEvent.detected_at)
    w_rows = (
        db.query(wday.label("d"), func.count(WastageEvent.id), func.coalesce(func.sum(WastageEvent.estimated_cost), 0.0), func.coalesce(func.sum(WastageEvent.estimated_wasted_kwh), 0.0))
        .filter(WastageEvent.household_id == household.id, WastageEvent.detected_at >= rng["start"], WastageEvent.detected_at <= rng["end"])
        .group_by(wday)
        .all()
    )
    wastage_over_time = [{"date": str(d)[:10], "count": int(c), "estimated_cost": round(float(cost), 2), "estimated_kwh": round(float(kwh), 4)} for d, c, cost, kwh in w_rows]

    prev_total = total_kwh(db, household.id, rng["prev_start"], rng["prev_end"])
    peak = hourly_peak(db, household.id, rng["start"], rng["end"])

    return {
        "household": {"id": household.id, "name": household.name, "is_demo": household.is_demo},
        "range": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in rng.items()},
        "currency": hs.currency if hs else "INR",
        "tariff_rate": tariff,
        "summary": {
            "total_kwh": round(total, 4),
            "total_cost": round(total * tariff, 2),
            "previous_total_kwh": round(prev_total, 4),
            "change_pct": round((total - prev_total) / prev_total * 100.0, 1) if prev_total > 0 else None,
            "peak_power_w": peak["power_w"] if peak else None,
            "peak_at": peak["ts"] if peak else None,
            "avg_daily_kwh": round(total / max(rng["days"], 1e-6), 4),
            "data_contains_demo": bool(household.is_demo),
        },
        "consumption": {
            "daily": series,
            "weekly": _bucket(series, "week"),
            "monthly": _bucket(series, "month"),
        },
        "daily": series,
        "cost_trend": [{"date": p["date"], "cost": p["cost"]} for p in series],
        "room_comparison": sorted(room_comparison, key=lambda r: r["kwh"], reverse=True),
        "individual_comparison": residents,
        "attribution_breakdown": {
            "individual_kwh": round(individual, 4),
            "shared_kwh": round(shared, 4),
            "unassigned_kwh": round(unassigned, 4),
        },
        "distribution": distribution,
        "predicted_vs_actual": {
            "history": history_days,
            "forecast": forecast_points,
            "last_actual_kwh": last_actual,
            "forecast_daily": forecast.get("daily"),
            "forecast_monthly": forecast.get("monthly"),
            "disclosure": forecast.get("disclosure"),
        },
        "wastage_over_time": wastage_over_time,
        "predictions": forecast,
    }


def wastage_list(db: Session, household_id: int | None, status: str | None = None, room_id: int | None = None, range_key: str | None = None, limit: int = 200) -> list[dict[str, Any]]:
    rng = resolve_range(range_key or "30d")
    q = db.query(WastageEvent).filter(WastageEvent.detected_at >= rng["start"], WastageEvent.detected_at <= rng["end"])
    if household_id is not None:
        q = q.filter(WastageEvent.household_id == household_id)
    if status:
        q = q.filter(WastageEvent.status == status)
    if room_id is not None:
        q = q.filter(WastageEvent.room_id == room_id)
    events = q.order_by(WastageEvent.detected_at.desc()).limit(limit).all()
    room_names = {r.id: r.name for r in db.query(Room).all()}
    household_names = {h.id: h.name for h in db.query(Household).all()}
    return [
        {
            "id": e.id,
            "household_id": e.household_id,
            "household_name": household_names.get(e.household_id),
            "room_id": e.room_id,
            "room_name": room_names.get(e.room_id, "Unknown"),
            "detected_at": e.detected_at.isoformat(),
            "power_w": e.power_w,
            "duration_seconds": e.duration_seconds,
            "occupancy_status": e.occupancy_status,
            "detection_reason": e.detection_reason,
            "trigger": e.trigger,
            "severity": e.severity,
            "status": e.status,
            "recommended_action": e.recommended_action,
            "estimated_wasted_kwh": e.estimated_wasted_kwh,
            "estimated_cost": e.estimated_cost,
            "anomaly_score": e.anomaly_score,
            "is_demo": e.is_demo,
            "resolved_at": e.resolved_at.isoformat() if e.resolved_at else None,
            "resolved_by": e.resolved_by,
        }
        for e in events
    ]
