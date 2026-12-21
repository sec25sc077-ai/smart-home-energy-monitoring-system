"""Resident portal APIs (all scoped to the signed-in resident's household)."""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.core.security import audit, client_ip, get_current_user, hash_password, require_resident, user_role_name, verify_password
from app.database.db import get_db
from app.models import Household, Notification, Recommendation, Resident, Room, User, UserSession, Wearable, utcnow
from app.schemas.schemas import ChangePasswordRequest, ProfileUpdate, RecommendationUpdate, ResidentSettingsUpdate
from app.services import analytics, occupancy, recommendations, reporting

router = APIRouter(prefix="/resident", tags=["resident"])


def _household(db: Session, user: User) -> Household:
    household = db.get(Household, user.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    return household


@router.get("/profile")
def resident_profile(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    resident = db.query(Resident).filter(Resident.user_id == user.id).first()
    household = _household(db, user)
    wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first() if resident else None
    hs = household.settings
    loc = occupancy.resident_location(db, resident.id, hs.ble_presence_ttl_seconds if hs else None) if resident else None
    room = db.get(Room, loc["room_id"]) if loc else None
    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "mobile": user.mobile,
            "role": user_role_name(user),
            "email_verified": user.email_verified_at is not None,
            "notify_email": user.notify_email,
            "notify_in_app": user.notify_in_app,
            "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
            "created_at": user.created_at.isoformat(),
        },
        "resident": {
            "id": resident.id,
            "full_name": resident.full_name,
            "email": resident.email,
            "mobile": resident.mobile,
            "is_active": resident.is_active,
            "wearable_id": wearable.wearable_id if wearable else None,
            "wearable_status": wearable.status if wearable else "unassigned",
            "wearable_battery_pct": wearable.battery_pct if wearable else None,
            "last_detected_at": wearable.last_detected_at.isoformat() if wearable and wearable.last_detected_at else None,
            "current_room_id": room.id if room else None,
            "current_room_name": room.name if room else None,
            "location_confidence_note": "BLE RSSI gives an approximate room, not an exact position.",
        } if resident else None,
        "household": {"id": household.id, "name": household.name, "address": household.address, "is_demo": household.is_demo, "simulation_status": household.simulation_status},
    }


@router.patch("/profile")
def update_profile(payload: ProfileUpdate, request: Request, user: User = Depends(require_resident), db: Session = Depends(get_db)):
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        resident = db.query(Resident).filter(Resident.user_id == user.id).first()
        if resident is not None:
            resident.full_name = payload.full_name.strip()
    if payload.mobile is not None:
        user.mobile = payload.mobile
    db.commit()
    audit(db, user.email, "profile_updated", "user", user.id, user=user, ip=client_ip(request))
    return {"message": "Profile updated.", "full_name": user.full_name, "mobile": user.mobile}


@router.get("/dashboard")
def resident_dashboard(
    range_key: str = Query("today", alias="range"),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    household = _household(db, user)
    data = analytics.overview(db, household, range_key, date_from, date_to)
    resident = db.query(Resident).filter(Resident.user_id == user.id).first()
    me = None
    if resident is not None:
        energy = analytics.resident_energy(db, user, range_key, date_from, date_to)
        me = {
            "resident_id": resident.id,
            "full_name": resident.full_name,
            "wearable_id": energy["resident"]["wearable_id"] if energy.get("resident") else None,
            "current_room_name": energy["resident"]["current_room_name"] if energy.get("resident") else None,
            "today_kwh": energy["today_kwh"],
            "today_cost": round(energy["today_kwh"] * energy["tariff_rate"], 2),
            "period_kwh": energy["period_kwh"],
            "period_cost": energy["period_cost"],
        }
    data["me"] = me
    unread = (
        db.query(Notification)
        .filter(Notification.household_id == household.id, Notification.is_read.is_(False), Notification.user_id.is_(None) | (Notification.user_id == user.id))
        .count()
    )
    data["unread_notifications"] = unread
    return data


@router.get("/energy")
def resident_energy(
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = Query(None),
    date_to: str | None = Query(None),
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    data = analytics.resident_energy(db, user, range_key, date_from, date_to)
    return data


# --------------------------------------------------------------------------- #
# Notifications
# --------------------------------------------------------------------------- #
def _notification_dict(n: Notification) -> dict[str, Any]:
    return {
        "id": n.id,
        "household_id": n.household_id,
        "room_id": n.room_id,
        "alert_type": n.alert_type,
        "severity": n.severity,
        "title": n.title,
        "message": n.message,
        "suggested_action": n.suggested_action,
        "is_read": n.is_read,
        "read_at": n.read_at.isoformat() if n.read_at else None,
        "email_status": n.email_status,
        "email_error": n.email_error,
        "is_demo": n.is_demo,
        "created_at": n.created_at.isoformat(),
    }


@router.get("/notifications")
def resident_notifications(
    unread_only: bool = False,
    limit: int = Query(100, ge=1, le=300),
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    base = db.query(Notification).filter(
        Notification.household_id == user.household_id,
        Notification.user_id.is_(None) | (Notification.user_id == user.id),
    )
    unread = base.filter(Notification.is_read.is_(False)).count()
    query = base.filter(Notification.is_read.is_(False)) if unread_only else base
    items = query.order_by(Notification.created_at.desc()).limit(limit).all()
    room_names = {r.id: r.name for r in db.query(Room).filter(Room.household_id == user.household_id).all()}
    out = []
    for item in items:
        row = _notification_dict(item)
        row["room_name"] = room_names.get(item.room_id) if item.room_id else None
        out.append(row)
    return {"unread_count": int(unread), "total": len(out), "notifications": out}


def _get_notification(db: Session, notification_id: int, user: User) -> Notification:
    notification = db.get(Notification, notification_id)
    if notification is None or notification.household_id != user.household_id:
        raise HTTPException(status_code=404, detail="Notification not found")
    return notification


@router.post("/notifications/{notification_id}/read")
def mark_notification_read(notification_id: int, user: User = Depends(require_resident), db: Session = Depends(get_db)):
    notification = _get_notification(db, notification_id, user)
    notification.is_read = True
    notification.read_at = utcnow()
    db.commit()
    return {"message": "Marked as read.", "id": notification.id, "is_read": True}


@router.post("/notifications/read-all")
def mark_all_read(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    now = utcnow()
    updated = (
        db.query(Notification)
        .filter(Notification.household_id == user.household_id, Notification.user_id.is_(None) | (Notification.user_id == user.id), Notification.is_read.is_(False))
        .update({"is_read": True, "read_at": now}, synchronize_session=False)
    )
    db.commit()
    return {"message": f"Marked {updated} notification(s) as read.", "updated": int(updated)}


@router.delete("/notifications")
def clear_notifications(scope: str = Query("read", pattern="^(read|all)$"), user: User = Depends(require_resident), db: Session = Depends(get_db)):
    query = db.query(Notification).filter(Notification.household_id == user.household_id, Notification.user_id.is_(None) | (Notification.user_id == user.id))
    if scope == "read":
        query = query.filter(Notification.is_read.is_(True))
    deleted = query.delete(synchronize_session=False)
    db.commit()
    return {"message": f"Cleared {deleted} notification(s).", "deleted": int(deleted)}


# --------------------------------------------------------------------------- #
# Recommendations
# --------------------------------------------------------------------------- #
@router.get("/recommendations")
def resident_recommendations(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    items = (
        db.query(Recommendation)
        .filter(Recommendation.household_id == user.household_id)
        .order_by(Recommendation.status.asc(), Recommendation.estimated_saving_cost.desc())
        .all()
    )
    if not items:
        recommendations.generate_recommendations(db, user.household_id)
        items = db.query(Recommendation).filter(Recommendation.household_id == user.household_id).order_by(Recommendation.estimated_saving_cost.desc()).all()
    rooms = {r.id: r.name for r in db.query(Room).filter(Room.household_id == user.household_id).all()}
    active = [i for i in items if i.status == "active"]
    return {
        "total": len(items),
        "active": len(active),
        "estimated_monthly_saving_kwh": round(sum(i.estimated_saving_kwh for i in active), 2),
        "estimated_monthly_saving_cost": round(sum(i.estimated_saving_cost for i in active), 2),
        "savings_note": recommendations.SAVINGS_NOTE,
        "recommendations": [recommendations.recommendation_payload(i, rooms.get(i.room_id)) for i in items],
    }


@router.post("/recommendations/refresh")
def refresh_recommendations(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    recommendations.generate_recommendations(db, user.household_id, is_demo=False)
    return {"message": "Recommendations refreshed from your latest data."}


@router.patch("/recommendations/{recommendation_id}")
def update_recommendation(recommendation_id: int, payload: RecommendationUpdate, user: User = Depends(require_resident), db: Session = Depends(get_db)):
    rec = db.get(Recommendation, recommendation_id)
    if rec is None or rec.household_id != user.household_id:
        raise HTTPException(status_code=404, detail="Recommendation not found")
    rec.status = payload.status
    db.commit()
    return {"message": f"Recommendation marked as {payload.status}.", "id": rec.id, "status": rec.status}


# --------------------------------------------------------------------------- #
# Settings, password change, export
# --------------------------------------------------------------------------- #
@router.get("/settings")
def resident_settings(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    household = _household(db, user)
    hs = household.settings
    if hs is None:
        raise HTTPException(status_code=500, detail="Household settings missing")
    return {
        "profile": {"full_name": user.full_name, "email": user.email, "mobile": user.mobile, "notify_email": user.notify_email, "notify_in_app": user.notify_in_app},
        "household": {"id": household.id, "name": household.name, "address": household.address, "is_demo": household.is_demo},
        "energy": {
            "currency": hs.currency,
            "tariff_rate": hs.tariff_rate,
            "monthly_budget": hs.monthly_budget,
            "wastage_power_threshold_w": hs.wastage_power_threshold_w,
            "wastage_duration_seconds": hs.wastage_duration_seconds,
            "occupancy_timeout_seconds": hs.occupancy_timeout_seconds,
            "high_power_threshold_w": hs.high_power_threshold_w,
            "night_start_hour": hs.night_start_hour,
            "night_end_hour": hs.night_end_hour,
            "baseline_exempt_w": hs.baseline_exempt_w,
        },
        "notifications": {"household_in_app": hs.notify_in_app, "household_email": hs.notify_email, "personal_in_app": user.notify_in_app, "personal_email": user.notify_email},
        "privacy": {"share_analytics": hs.privacy_share_analytics},
        "email_delivery_configured": __import__("app.config", fromlist=["settings"]).settings.email_configured,
    }


@router.patch("/settings")
def update_resident_settings(payload: ResidentSettingsUpdate, request: Request, user: User = Depends(require_resident), db: Session = Depends(get_db)):
    household = _household(db, user)
    hs = household.settings
    if hs is None:
        raise HTTPException(status_code=500, detail="Household settings missing")
    resident = db.query(Resident).filter(Resident.user_id == user.id).first()
    changes: list[str] = []
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
        if resident:
            resident.full_name = payload.full_name.strip()
        changes.append("full_name")
    if payload.mobile is not None:
        user.mobile = payload.mobile
        if resident:
            resident.mobile = payload.mobile
        changes.append("mobile")
    if payload.household_name is not None:
        new_name = payload.household_name.strip()
        clash = db.query(Household).filter(Household.name.ilike(new_name), Household.id != household.id).first()
        if clash is not None:
            raise HTTPException(status_code=409, detail="Another household already uses that name.")
        household.name = new_name
        changes.append("household_name")
    if payload.address is not None:
        household.address = payload.address.strip()
        changes.append("address")
    for field in (
        "tariff_rate",
        "monthly_budget",
        "wastage_power_threshold_w",
        "wastage_duration_seconds",
        "occupancy_timeout_seconds",
        "baseline_exempt_w",
        "high_power_threshold_w",
        "notify_in_app",
        "notify_email",
        "privacy_share_analytics",
        "night_start_hour",
        "night_end_hour",
    ):
        value = getattr(payload, field)
        if value is not None:
            setattr(hs, field, value)
            changes.append(field)
    if payload.notify_in_app is not None:
        user.notify_in_app = payload.notify_in_app
    if payload.notify_email is not None:
        user.notify_email = payload.notify_email
    db.commit()
    audit(db, user.email, "settings_updated", "household", household.id, ", ".join(changes), user=user, ip=client_ip(request))
    return {"message": "Settings saved.", "updated": changes}


@router.post("/change-password")
def change_password(payload: ChangePasswordRequest, request: Request, user: User = Depends(require_resident), db: Session = Depends(get_db)):
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=401, detail="Current password is incorrect.")
    if verify_password(payload.new_password, user.password_hash):
        raise HTTPException(status_code=400, detail="The new password must be different from the current password.")
    user.password_hash = hash_password(payload.new_password)
    for session in db.query(UserSession).filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)).all():
        session.revoked_at = utcnow()
    db.commit()
    audit(db, user.email, "password_changed", "user", user.id, user=user, ip=client_ip(request))
    return {"message": "Password changed successfully. Please sign in again with your new password.", "re_login_required": True}


@router.get("/reports")
def resident_report(
    format: str = Query("csv", pattern="^(csv|pdf)$"),
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    request: Request = None,  # type: ignore[assignment]
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    household = _household(db, user)
    audit(db, user.email, "report_exported", "household", household.id, f"format={format}", user=user, ip=client_ip(request))
    if format == "csv":
        content = reporting.export_csv(db, [household], range_key, date_from, date_to)
        filename = f"energy-report-household-{household.id}.csv"
        return Response(content=content, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{filename}"'})
    content_bytes = reporting.export_pdf(db, [household], range_key, date_from, date_to)
    filename = f"energy-report-household-{household.id}.pdf"
    return Response(content=content_bytes, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{filename}"'})
