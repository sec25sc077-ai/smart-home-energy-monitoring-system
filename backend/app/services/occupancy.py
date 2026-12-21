"""Room occupancy state machine combining PIR motion and BLE presence.

States: occupied, uncertain, unoccupied, unknown.

* A PIR motion event (or a confident gateway/Gateway-computed state) refreshes
  the room's last activity time.
* A brief absence of PIR motion does NOT mean the room is empty: the room stays
  `occupied` for `occupancy_timeout_seconds`, then becomes `uncertain` for one
  more timeout window, and only then `unoccupied` (unless BLE presence or motion
  refreshes activity).
* BLE presence keeps a room occupied even without fresh PIR motion.
* If no BLE signal is available the resident is shown as unidentified; no
  identity is invented.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.config import settings
from app.models import BLEDetectionEvent, HouseholdSettings, Resident, Room, Wearable, utcnow


def _ttl(hs: HouseholdSettings | None) -> int:
    return int(hs.ble_presence_ttl_seconds if hs else settings.ble_presence_ttl_seconds)


def _timeout(hs: HouseholdSettings | None) -> int:
    return int(hs.occupancy_timeout_seconds if hs else settings.occupancy_timeout_seconds)


def recent_ble_events(db: Session, household_id: int, ttl_seconds: int | None = None) -> list[BLEDetectionEvent]:
    ttl = ttl_seconds or settings.ble_presence_ttl_seconds
    since = utcnow() - timedelta(seconds=ttl)
    return (
        db.query(BLEDetectionEvent)
        .filter(BLEDetectionEvent.household_id == household_id, BLEDetectionEvent.ts >= since)
        .order_by(BLEDetectionEvent.ts.desc())
        .limit(400)
        .all()
    )


def ble_presence(db: Session, household_id: int, ttl_seconds: int | None = None) -> dict[int, dict[str, Any]]:
    """Latest BLE sighting per identified resident within the presence TTL."""
    presence: dict[int, dict[str, Any]] = {}
    for event in recent_ble_events(db, household_id, ttl_seconds):
        if event.resident_id is None or event.resident_id in presence:
            continue
        presence[event.resident_id] = {
            "resident_id": event.resident_id,
            "room_id": event.room_id,
            "rssi": event.rssi,
            "wearable_id": event.wearable_id,
            "last_detected_at": event.ts,
        }
    return presence


def room_residents(db: Session, household_id: int, room_id: int, hs: HouseholdSettings | None = None) -> list[dict[str, Any]]:
    """Residents currently identified in a room, strongest signal first."""
    presence = ble_presence(db, household_id, _ttl(hs))
    here = [p for p in presence.values() if p["room_id"] == room_id]
    return sorted(here, key=lambda p: p["rssi"], reverse=True)


def resident_location(db: Session, resident_id: int, ttl_seconds: int | None = None) -> dict[str, Any] | None:
    ttl = ttl_seconds or settings.ble_presence_ttl_seconds
    since = utcnow() - timedelta(seconds=ttl)
    latest = (
        db.query(BLEDetectionEvent)
        .filter(BLEDetectionEvent.resident_id == resident_id, BLEDetectionEvent.ts >= since)
        .order_by(BLEDetectionEvent.ts.desc())
        .first()
    )
    if latest is None:
        return None
    return {"room_id": latest.room_id, "rssi": latest.rssi, "last_detected_at": latest.ts}


def compute_status(last_activity: datetime | None, now: datetime, timeout_seconds: int) -> str:
    if last_activity is None:
        return "unknown"
    age = (now - last_activity).total_seconds()
    if age <= timeout_seconds:
        return "occupied"
    if age <= timeout_seconds * 2:
        return "uncertain"
    return "unoccupied"


def apply_occupancy_state(room: Room, state: str, ts: datetime, hs: HouseholdSettings | None = None) -> None:
    """Anchor the room's last-activity time to the reported state.

    `motion`/`occupied` -> activity now. `uncertain` -> activity placed just past
    one timeout. `unoccupied` -> activity placed just past two timeouts, so the
    state machine reports unoccupied immediately. `clear` leaves the timeout to
    run from the last real motion (brief gaps never empty a room).
    """
    timeout = _timeout(hs)
    state = state.lower()
    # A small clock skew (device timestamp slightly ahead of the server) must not
    # leave an explicitly unoccupied room looking occupied.
    base = min(ts, utcnow())
    if state in ("motion", "occupied"):
        anchor = ts
    elif state == "uncertain":
        anchor = base - timedelta(seconds=timeout + 1)
    elif state == "unoccupied":
        anchor = base - timedelta(seconds=timeout * 2 + 1)
        # Explicit unoccupied overrides older BLE sightings (e.g. a band that left).
        room.occupancy_changed_at = base
    else:  # clear
        return
    if room.last_motion_at is None or anchor > room.last_motion_at or state == "unoccupied":
        room.last_motion_at = anchor


def refresh_room_occupancy(
    db: Session,
    room: Room,
    hs: HouseholdSettings | None,
    latest_ble_ts: datetime | None = None,
    now: datetime | None = None,
    commit: bool = False,
) -> str:
    now = now or utcnow()
    activity = room.last_motion_at
    ignore_ble = (
        room.occupancy_status == "unoccupied"
        and room.occupancy_changed_at is not None
        and latest_ble_ts is not None
        and latest_ble_ts < room.occupancy_changed_at
    )
    if latest_ble_ts is not None and not ignore_ble and (activity is None or latest_ble_ts > activity):
        activity = latest_ble_ts
    status = compute_status(activity, now, _timeout(hs))
    if status != room.occupancy_status:
        room.occupancy_status = status
        room.occupancy_changed_at = now
        if commit:
            db.commit()
    return status


def refresh_household_occupancy(db: Session, household_id: int, hs: HouseholdSettings | None = None, commit: bool = True) -> list[dict[str, Any]]:
    if hs is None:
        hs = db.query(HouseholdSettings).filter(HouseholdSettings.household_id == household_id).first()
    presence = ble_presence(db, household_id, _ttl(hs))
    ble_ts_by_room: dict[int, datetime] = {}
    for item in presence.values():
        rid = item["room_id"]
        ts = item["last_detected_at"]
        if rid not in ble_ts_by_room or ts > ble_ts_by_room[rid]:
            ble_ts_by_room[rid] = ts
    now = utcnow()
    changes: list[dict[str, Any]] = []
    for room in db.query(Room).filter(Room.household_id == household_id, Room.is_active.is_(True)).all():
        before = room.occupancy_status
        after = refresh_room_occupancy(db, room, hs, ble_ts_by_room.get(room.id), now)
        if after != before:
            changes.append({"room_id": room.id, "name": room.name, "occupancy_status": after})
    if commit:
        db.commit()
    return changes


def wearable_for_resident(db: Session, resident_id: int) -> Wearable | None:
    return db.query(Wearable).filter(Wearable.resident_id == resident_id).first()


def active_residents(db: Session, household_id: int) -> list[Resident]:
    return (
        db.query(Resident)
        .filter(Resident.household_id == household_id, Resident.is_active.is_(True))
        .order_by(Resident.id)
        .all()
    )
