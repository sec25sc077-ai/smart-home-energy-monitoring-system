"""Room-level APIs for residents (own household only)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.security import require_resident
from app.database.db import get_db
from app.models import Household, Resident, Room, User
from app.services import analytics

router = APIRouter(prefix="/rooms", tags=["rooms"])


def _room_for_user(db: Session, room_id: int, user: User) -> tuple[Room, Household]:
    room = db.get(Room, room_id)
    if room is None or room.household_id != user.household_id:
        # Do not reveal whether a room exists in another household.
        raise HTTPException(status_code=404, detail="Room not found")
    household = db.get(Household, room.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    return room, household


@router.get("")
def list_rooms(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    household = db.get(Household, user.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    cards = analytics.room_cards(db, household)
    return {"household_id": household.id, "count": len(cards), "rooms": cards}


@router.get("/{room_id}")
def get_room(
    room_id: int,
    range_key: str = Query("7d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    room, household = _room_for_user(db, room_id, user)
    return analytics.room_detail(db, household, room, range_key, date_from, date_to)


@router.get("/{room_id}/energy")
def room_energy(
    room_id: int,
    range_key: str = Query("7d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    room, household = _room_for_user(db, room_id, user)
    detail = analytics.room_detail(db, household, room, range_key, date_from, date_to)
    return {
        "room": {"id": room.id, "name": room.name, "room_type": room.room_type},
        "range": detail["range"],
        "currency": detail["currency"],
        "tariff_rate": detail["tariff_rate"],
        "series": detail["series"],
        "current": detail["room"],
    }


@router.get("/{room_id}/occupancy")
def room_occupancy(room_id: int, user: User = Depends(require_resident), db: Session = Depends(get_db)):
    room, household = _room_for_user(db, room_id, user)
    detail = analytics.room_detail(db, household, room, "today")
    return {
        "room": {"id": room.id, "name": room.name},
        "occupancy_status": room.occupancy_status,
        "occupancy_changed_at": room.occupancy_changed_at.isoformat() if room.occupancy_changed_at else None,
        "last_motion_at": room.last_motion_at.isoformat() if room.last_motion_at else None,
        "identified_residents": detail["identified_residents"],
        "occupancy_events": detail["occupancy_events"],
        "ble_events": detail["ble_events"],
        "occupancy_note": (
            "Occupancy combines PIR motion and BLE wearable presence. A room stays occupied for the configured "
            "timeout after the last activity, then becomes uncertain, then unoccupied. BLE RSSI only gives an approximate room."
        ),
    }
