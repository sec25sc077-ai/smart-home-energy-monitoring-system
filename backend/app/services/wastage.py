"""Wastage detection: rule engine (unoccupied room consumption) + Isolation Forest.

Room-specific thresholds include an appliance allowance so that legitimate
standing loads such as a refrigerator never count as wastage:

    effective_threshold(room) = wastage_power_threshold_w + room_allowance_w(room_type)

A rule event requires the room to be `unoccupied` AND consumption above the
effective threshold for `wastage_duration_seconds` (not a single sample).
"""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.ml import anomaly as anomaly_ml
from app.models import EnergyReading, HouseholdSettings, Room, WastageEvent, utcnow
from app.services import realtime

logger = logging.getLogger("smarthome.wastage")

# Standing-load allowance (W) by room type. Appliances that must stay on
# (refrigerator, router, standby electronics) are excluded from wastage.
ROOM_ALLOWANCE_W: dict[str, float] = {
    "kitchen": 130.0,   # refrigerator
    "living": 25.0,     # router / standby media
    "bedroom": 8.0,
    "bathroom": 8.0,
    "study": 18.0,      # router / laptop standby
    "general": 15.0,
}

# In-memory sustained-consumption candidates: room_id -> {"since": dt, "last_ts": dt, "max_power": w}
_candidates: dict[int, dict[str, Any]] = {}
# Event cooldowns: (room_id, trigger) -> last event datetime
_cooldown: dict[tuple[int, str], Any] = {}

RULE_COOLDOWN_MINUTES = 10
ML_COOLDOWN_MINUTES = 30


def room_allowance(room: Room) -> float:
    return ROOM_ALLOWANCE_W.get((room.room_type or "general").lower(), 15.0)


def effective_threshold(room: Room, hs: HouseholdSettings) -> float:
    return max(float(hs.wastage_power_threshold_w) + room_allowance(room), float(hs.baseline_exempt_w) + room_allowance(room))


def recommended_action(room: Room, power_w: float) -> str:
    if room.room_type == "kitchen":
        return f"Check cooking appliances in the {room.name} (kettle, hob, microwave) and switch off anything not in use."
    if room.room_type == "bathroom":
        return f"Check the water heater and lights in the {room.name}; switch them off when the room is empty."
    if room.room_type == "bedroom":
        return f"Switch off lights, fans, chargers and heaters in the {room.name} when nobody is there."
    if room.room_type == "study":
        return f"Turn off computers, monitors and chargers in the {room.name} when the room is unoccupied."
    return f"Switch off lights and appliances in the {room.name}, or confirm they must stay on."


def classify_rule_severity(power_w: float, duration_seconds: int, hs: HouseholdSettings) -> str:
    if power_w >= hs.high_power_threshold_w * 0.75 or power_w >= 1500:
        return "critical"
    if power_w >= 700 or duration_seconds >= hs.wastage_duration_seconds * 6:
        return "high"
    if power_w >= 250:
        return "medium"
    return "low"


def classify_ml_severity(score: float) -> str:
    if score >= 99.0:
        return "high"
    if score >= 97.5:
        return "medium"
    return "low"


def _record_event(
    db: Session,
    *,
    household_id: int,
    room: Room,
    hs: HouseholdSettings,
    power_w: float,
    duration_seconds: int,
    occupancy_status: str,
    reason: str,
    trigger: str,
    severity: str,
    anomaly_score: float | None,
    is_demo: bool,
) -> WastageEvent:
    wasted_kwh = (power_w / 1000.0) * (min(max(duration_seconds, 60), 3600) / 3600.0)
    event = WastageEvent(
        household_id=household_id,
        room_id=room.id,
        detected_at=utcnow(),
        power_w=round(power_w, 1),
        duration_seconds=int(duration_seconds),
        occupancy_status=occupancy_status,
        detection_reason=reason,
        trigger=trigger,
        severity=severity,
        recommended_action=recommended_action(room, power_w),
        status="open",
        estimated_wasted_kwh=round(wasted_kwh, 4),
        estimated_cost=round(wasted_kwh * hs.tariff_rate, 2),
        anomaly_score=anomaly_score,
        is_demo=is_demo,
    )
    db.add(event)
    db.commit()
    db.refresh(event)
    _cooldown[(room.id, trigger)] = utcnow()
    if trigger == "combined":
        _cooldown[(room.id, "rule")] = utcnow()
        _cooldown[(room.id, "ml")] = utcnow()
    if trigger == "rule":
        _cooldown[(room.id, "rule")] = utcnow()
    if trigger == "ml":
        _cooldown[(room.id, "ml")] = utcnow()

    realtime.publish(
        "wastage",
        household_id,
        {
            "id": event.id,
            "room_id": room.id,
            "room_name": room.name,
            "power_w": event.power_w,
            "severity": event.severity,
            "trigger": event.trigger,
            "detection_reason": event.detection_reason,
            "detected_at": event.detected_at.isoformat(),
            "is_demo": is_demo,
        },
    )

    # Alert + recommendation side effects (imports kept local to avoid cycles).
    from app.services.notifications import create_notification
    from app.services.recommendations import generate_recommendations

    if trigger in ("rule", "combined"):
        create_notification(
            db,
            household_id=household_id,
            room_id=room.id,
            alert_type="unoccupied_room_consumption",
            severity=severity,
            title=f"Electricity used in unoccupied {room.name}",
            message=(
                f"{power_w:.0f} W was consumed in the {room.name} while it was unoccupied for "
                f"{duration_seconds} seconds. {reason}"
            ),
            suggested_action=event.recommended_action,
            is_demo=is_demo,
            dedupe_hours=0.25,
        )
    if trigger == "ml":
        create_notification(
            db,
            household_id=household_id,
            room_id=room.id,
            alert_type="unusual_consumption",
            severity=severity,
            title=f"Unusual consumption pattern in {room.name}",
            message=(
                f"The Isolation Forest model flagged {power_w:.0f} W in the {room.name} as unusual "
                f"for this room at this time (anomaly percentile {anomaly_score or 0:.1f})."
            ),
            suggested_action=event.recommended_action,
            is_demo=is_demo,
            dedupe_hours=0.5,
        )
    try:
        generate_recommendations(db, household_id, is_demo=is_demo)
    except Exception:  # noqa: BLE001 - recommendations are best effort
        logger.exception("Recommendation refresh failed for household %s", household_id)
        db.rollback()
    return event


def _in_cooldown(room_id: int, trigger: str, minutes: float) -> bool:
    last = _cooldown.get((room_id, trigger))
    return last is not None and (utcnow() - last) < timedelta(minutes=minutes)


def trigger_sample_wastage(db: Session, room: Room, hs: HouseholdSettings, power_w: float, is_demo: bool = True) -> WastageEvent:
    """Immediately create a documented demo wastage event for a room."""
    return _record_event(
        db,
        household_id=room.household_id,
        room=room,
        hs=hs,
        power_w=power_w,
        duration_seconds=max(hs.wastage_duration_seconds, 60),
        occupancy_status=room.occupancy_status if room.occupancy_status in ("unoccupied", "uncertain") else "unoccupied",
        reason=f"Sample DEMO event: {power_w:.0f} W drawn in the {room.name} while it was unoccupied.",
        trigger="rule",
        severity=classify_rule_severity(power_w, max(hs.wastage_duration_seconds, 60), hs),
        anomaly_score=None,
        is_demo=is_demo,
    )


def evaluate_reading(db: Session, reading: EnergyReading, room: Room, hs: HouseholdSettings) -> dict[str, Any]:
    """Run rule + ML detection for a freshly stored room reading."""
    is_demo = bool(reading.is_demo)
    now = reading.ts
    threshold = effective_threshold(room, hs)
    power = float(reading.power_w)
    status = room.occupancy_status
    result: dict[str, Any] = {"rule_candidate": False, "anomaly": False, "anomaly_score": None, "event_id": None}

    # ---- Rule engine: sustained consumption in an unoccupied room ----
    rule_due = False
    duration = 0
    candidate = _candidates.get(room.id)
    occupied_now = status in ("occupied", "unknown")
    if not occupied_now and power > threshold:
        if candidate is not None and (now - candidate["last_ts"]).total_seconds() <= 180:
            candidate["last_ts"] = now
            candidate["max_power"] = max(candidate["max_power"], power)
        else:
            candidate = {"since": now, "last_ts": now, "max_power": power}
            _candidates[room.id] = candidate
        duration = int((now - candidate["since"]).total_seconds())
        result["rule_candidate"] = True
        if duration >= hs.wastage_duration_seconds:
            rule_due = True
            result["duration"] = duration
    else:
        _candidates.pop(room.id, None)

    # ---- Isolation Forest ----
    ml = anomaly_ml.score_power(
        db, room.id, power, now, night_start=hs.night_start_hour, night_end=hs.night_end_hour
    )
    result["anomaly"] = bool(ml.get("is_anomaly"))
    result["anomaly_score"] = ml.get("score")
    ml_due = bool(ml.get("is_anomaly")) and not _in_cooldown(room.id, "ml", ML_COOLDOWN_MINUTES)
    # Avoid duplicate ML alerts for the same in-progress rule violation.
    if rule_due and _in_cooldown(room.id, "rule", RULE_COOLDOWN_MINUTES):
        ml_due = False

    if rule_due and not _in_cooldown(room.id, "rule", RULE_COOLDOWN_MINUTES):
        score = ml.get("score")
        trigger = "combined" if ml.get("is_anomaly") else "rule"
        reason = (
            f"{power:.0f} W consumed while the room was {status} for {duration}s "
            f"(threshold {threshold:.0f} W after appliance allowance)."
        )
        if trigger == "combined":
            reason += f" Isolation Forest also flagged the pattern (percentile {score:.1f})."
        severity = classify_rule_severity(power, duration, hs)
        if trigger == "combined":
            severity = max(severity, classify_ml_severity(float(score)), key=lambda s: ["low", "medium", "high", "critical"].index(s))
        event = _record_event(
            db,
            household_id=room.household_id,
            room=room,
            hs=hs,
            power_w=power,
            duration_seconds=duration,
            occupancy_status=status,
            reason=reason,
            trigger=trigger,
            severity=severity,
            anomaly_score=float(score) if score is not None else None,
            is_demo=is_demo,
        )
        result["event_id"] = event.id
        _candidates.pop(room.id, None)
    elif ml_due:
        score = float(ml.get("score") or 0.0)
        reason = (
            f"Isolation Forest flagged {power:.0f} W in the {room.name} as an unusual pattern "
            f"for this room and time of day (anomaly percentile {score:.1f}; "
            f"threshold {anomaly_ml.load_anomaly_model().threshold_percentile:.1f} if load persists)."
            if anomaly_ml.load_anomaly_model() is not None
            else f"Isolation Forest flagged {power:.0f} W as unusual."
        )
        event = _record_event(
            db,
            household_id=room.household_id,
            room=room,
            hs=hs,
            power_w=power,
            duration_seconds=max(int(ml.get("duration") or 60), 60),
            occupancy_status=status,
            reason=reason,
            trigger="ml",
            severity=classify_ml_severity(score),
            anomaly_score=score,
            is_demo=is_demo,
        )
        result["event_id"] = event.id
    return result


def reset_runtime_state(room_ids: list[int] | None = None) -> None:
    if room_ids is None:
        _candidates.clear()
        _cooldown.clear()
        return
    for room_id in room_ids:
        _candidates.pop(room_id, None)
        for key in list(_cooldown.keys()):
            if key[0] == room_id:
                _cooldown.pop(key, None)
