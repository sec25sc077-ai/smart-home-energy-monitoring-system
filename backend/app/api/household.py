"""Household APIs for residents."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from app.core.security import client_ip, require_resident
from app.database.db import get_db
from app.models import ESP32Device, Household, Resident, Room, User, Wearable
from app.services import analytics, occupancy

router = APIRouter(prefix="/household", tags=["household"])


def _household(db: Session, user: User) -> Household:
    household = db.get(Household, user.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    return household


@router.get("/details")
def household_details(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    household = _household(db, user)
    hs = household.settings
    residents = db.query(Resident).filter(Resident.household_id == household.id).order_by(Resident.id).all()
    wearables = {w.resident_id: w for w in db.query(Wearable).filter(Wearable.household_id == household.id).all()}
    presence = occupancy.ble_presence(db, household.id, hs.ble_presence_ttl_seconds if hs else None)
    rooms = db.query(Room).filter(Room.household_id == household.id, Room.is_active.is_(True)).all()
    devices = db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.is_active.is_(True)).all()
    return {
        "household": {
            "id": household.id,
            "name": household.name,
            "address": household.address,
            "is_demo": household.is_demo,
            "simulation_status": household.simulation_status,
            "last_sync_at": household.last_sync_at.isoformat() if household.last_sync_at else None,
            "created_at": household.created_at.isoformat(),
        },
        "settings": {
            "tariff_rate": hs.tariff_rate if hs else 7.5,
            "currency": hs.currency if hs else "INR",
            "monthly_budget": hs.monthly_budget if hs else 0.0,
            "wastage_power_threshold_w": hs.wastage_power_threshold_w if hs else 80.0,
            "occupancy_timeout_seconds": hs.occupancy_timeout_seconds if hs else 180,
        },
        "counts": {"residents": len(residents), "rooms": len(rooms), "devices": len(devices), "devices_online": sum(1 for d in devices if d.status == "online")},
        "residents": [
            {
                "id": r.id,
                "full_name": r.full_name,
                "has_account": r.user_id is not None,
                "is_active": r.is_active,
                "wearable_id": wearables[r.id].wearable_id if r.id in wearables else None,
                "wearable_status": wearables[r.id].status if r.id in wearables else "unassigned",
                "current_room_id": presence.get(r.id, {}).get("room_id"),
                "rssi": presence.get(r.id, {}).get("rssi"),
                "last_detected_at": wearables[r.id].last_detected_at.isoformat() if r.id in wearables and wearables[r.id].last_detected_at else None,
            }
            for r in residents
        ],
        "rooms": [{"id": r.id, "name": r.name, "room_type": r.room_type, "occupancy_status": r.occupancy_status} for r in rooms],
        "devices": [
            {"device_id": d.device_id, "name": d.name, "device_type": d.device_type, "status": d.status, "room_id": d.room_id, "last_seen_at": d.last_seen_at.isoformat() if d.last_seen_at else None}
            for d in devices
        ],
    }


@router.get("/energy")
def household_energy(
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    household = _household(db, user)
    return analytics.household_energy(db, household, range_key, date_from, date_to)


@router.get("/rooms")
def household_rooms(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    household = _household(db, user)
    cards = analytics.room_cards(db, household)
    return {"household_id": household.id, "count": len(cards), "rooms": cards}


@router.get("/reports")
def household_report(
    format: str = Query("csv", pattern="^(csv|pdf)$"),
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    request: Request = None,  # type: ignore[assignment]
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    from app.core.security import audit
    from app.services import reporting
    from fastapi import Response

    household = _household(db, user)
    audit(db, user.email, "report_exported", "household", household.id, f"format={format}", user=user, ip=client_ip(request))
    if format == "csv":
        content = reporting.export_csv(db, [household], range_key, date_from, date_to)
        return Response(content=content, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="household-{household.id}-energy-report.csv"'})
    content_bytes = reporting.export_pdf(db, [household], range_key, date_from, date_to)
    return Response(content=content_bytes, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="household-{household.id}-energy-report.pdf"'})
