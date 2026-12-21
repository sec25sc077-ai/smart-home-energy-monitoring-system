"""Alert and notification creation with honest email delivery status."""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.config import settings
from app.models import HouseholdSettings, Notification, User, utcnow
from app.services import realtime
from app.services.emailer import send_alert_email

logger = logging.getLogger("smarthome.notifications")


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
        "email_status": n.email_status,
        "is_demo": n.is_demo,
        "created_at": n.created_at.isoformat(),
    }


def _email_recipients(db: Session, household_id: int) -> list[str]:
    users = (
        db.query(User)
        .filter(
            User.household_id == household_id,
            User.is_active.is_(True),
            User.email_verified_at.isnot(None),
            User.notify_email.is_(True),
        )
        .all()
    )
    return [u.email for u in users]


def create_notification(
    db: Session,
    *,
    household_id: int,
    alert_type: str,
    severity: str,
    title: str,
    message: str,
    suggested_action: str = "",
    room_id: int | None = None,
    user_id: int | None = None,
    is_demo: bool = False,
    dedupe_hours: float = 0.0,
    send_email: bool = True,
) -> Notification | None:
    """Create an in-app alert and optionally email it.

    Returns None when an identical alert is still inside its dedupe window.
    `email_status` records the real outcome: sent | failed | skipped |
    not_configured. The API never reports "sent" unless the provider accepted it.
    """
    if dedupe_hours > 0:
        since = utcnow() - timedelta(hours=dedupe_hours)
        query = db.query(Notification).filter(
            Notification.household_id == household_id,
            Notification.alert_type == alert_type,
            Notification.title == title[:160],
            Notification.created_at >= since,
        )
        if room_id is None:
            query = query.filter(Notification.room_id.is_(None))
        else:
            query = query.filter(Notification.room_id == room_id)
        if query.first() is not None:
            return None

    hs = db.query(HouseholdSettings).filter(HouseholdSettings.household_id == household_id).first()
    notification = Notification(
        household_id=household_id,
        user_id=user_id,
        room_id=room_id,
        alert_type=alert_type,
        severity=severity,
        title=title[:160],
        message=message,
        suggested_action=suggested_action,
        email_status="skipped",
        is_demo=is_demo,
    )
    db.add(notification)
    db.commit()
    db.refresh(notification)

    if send_email and hs is not None and hs.notify_email:
        recipients = _email_recipients(db, household_id)
        if recipients:
            if not settings.email_configured:
                notification.email_status = "not_configured"
                notification.email_error = "No email provider is configured on the server."
                db.commit()
            else:
                sent_to: list[str] = []
                errors: list[str] = []
                for address in recipients:
                    status, error = send_alert_email(address, notification.title, notification.message, notification.suggested_action)
                    if status == "sent":
                        sent_to.append(address)
                    else:
                        errors.append(error or "delivery failed")
                if sent_to and not errors:
                    notification.email_status = "sent"
                elif sent_to:
                    notification.email_status = "sent"
                    notification.email_error = "; ".join(errors)[:250]
                else:
                    notification.email_status = "failed"
                    notification.email_error = ("; ".join(errors) or "delivery failed")[:250]
                db.commit()

    realtime.publish("notification", household_id, _notification_dict(notification))
    return notification


def notify_host_audit(event: dict[str, Any]) -> None:
    """Push an audit event to host dashboards in real time."""
    realtime.publish("audit", None, event)
