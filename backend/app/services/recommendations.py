"""Rule-based, data-driven energy-saving recommendations.

Savings figures are clearly labelled estimates: they assume typical
appliance run-times and should not be read as guaranteed results.
"""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import (
    EnergyPrediction,
    EnergyReading,
    Household,
    HouseholdSettings,
    Recommendation,
    Room,
    WastageEvent,
    utcnow,
)

logger = logging.getLogger("smarthome.recommendations")

SAVINGS_NOTE = (
    "Estimated savings assume typical appliance run-times for a month and are not guaranteed. "
    "They are calculated from your metered power and the electricity tariff in your settings."
)


def _candidate(
    category: str,
    title: str,
    description: str,
    reason: str,
    room_id: int | None,
    saving_kwh: float,
    tariff: float,
    priority: str,
) -> dict[str, Any]:
    saving_kwh = round(max(saving_kwh, 0.0), 2)
    return {
        "category": category,
        "title": title[:160],
        "description": description,
        "reason": reason,
        "room_id": room_id,
        "estimated_saving_kwh": saving_kwh,
        "estimated_saving_cost": round(saving_kwh * tariff, 2),
        "priority": priority,
    }


def _night_vs_day(db: Session, household_id: int, hs: HouseholdSettings, days: int = 7) -> tuple[float, float]:
    since = utcnow() - timedelta(days=days)
    rows = (
        db.query(EnergyReading.ts, EnergyReading.power_w)
        .filter(
            EnergyReading.household_id == household_id,
            EnergyReading.room_id.isnot(None),
            EnergyReading.ts >= since,
        )
        .all()
    )
    night_vals: list[float] = []
    day_vals: list[float] = []
    for ts, power in rows:
        hour = ts.hour
        night = (hs.night_start_hour <= hour or hour < hs.night_end_hour) if hs.night_start_hour > hs.night_end_hour else (hs.night_start_hour <= hour < hs.night_end_hour)
        (night_vals if night else day_vals).append(float(power))
    night_avg = sum(night_vals) / len(night_vals) if night_vals else 0.0
    day_avg = sum(day_vals) / len(day_vals) if day_vals else 0.0
    return night_avg, day_avg


def generate_recommendations(db: Session, household_id: int, is_demo: bool | None = None) -> list[Recommendation]:
    household = db.get(Household, household_id)
    if household is None:
        return []
    hs = db.query(HouseholdSettings).filter(HouseholdSettings.household_id == household_id).first()
    if hs is None:
        return []
    tariff = float(hs.tariff_rate)
    rooms = {r.id: r for r in db.query(Room).filter(Room.household_id == household_id).all()}
    since_7d = utcnow() - timedelta(days=7)
    candidates: list[dict[str, Any]] = []

    # 1) Open wastage events -> switch off unnecessary appliances.
    open_events = (
        db.query(WastageEvent)
        .filter(WastageEvent.household_id == household_id, WastageEvent.status.in_(["open", "acknowledged"]))
        .order_by(WastageEvent.power_w.desc())
        .limit(20)
        .all()
    )
    seen_rule_rooms: set[int] = set()
    for ev in open_events:
        room = rooms.get(ev.room_id)
        if room is None:
            continue
        power = float(ev.power_w)
        if ev.trigger in ("rule", "combined") and room.id not in seen_rule_rooms:
            seen_rule_rooms.add(room.id)
            if power < 150:
                saving = power * 0.001 * 10 * 30  # 10 h/day
                candidates.append(
                    _candidate(
                        "standby",
                        f"Reduce standby consumption in the {room.name}",
                        f"Standby and always-on devices in the {room.name} draw about {power:.0f} W while nobody is there.",
                        f"Wastage event of {power:.0f} W recorded while the room was unoccupied.",
                        room.id,
                        saving,
                        tariff,
                        "medium",
                    )
                )
            elif power >= 1000:
                saving = power * 0.001 * 2 * 30  # 2 h/day avoided
                candidates.append(
                    _candidate(
                        "high_power_appliance",
                        f"Avoid leaving high-power appliances running unnecessarily in the {room.name}",
                        f"A {power:.0f} W load was left on in the unoccupied {room.name}. Switching it off after use avoids this waste.",
                        f"High-power wastage event ({power:.0f} W) while unoccupied.",
                        room.id,
                        saving,
                        tariff,
                        "high" if ev.severity in ("high", "critical") else "medium",
                    )
                )
            else:
                saving = power * 0.001 * 3 * 30 * 0.8
                candidates.append(
                    _candidate(
                        "unoccupied_lights",
                        f"Switch off unnecessary lights and appliances in the {room.name}",
                        f"Lights and appliances in the {room.name} were on while the room was empty.",
                        f"{power:.0f} W consumed in the {room.name} while it was unoccupied for {ev.duration_seconds} s.",
                        room.id,
                        saving,
                        tariff,
                        "high" if ev.severity in ("high", "critical") else "medium",
                    )
                )
        elif ev.trigger == "ml" and room.id not in seen_rule_rooms:
            seen_rule_rooms.add(room.id)
            saving = power * 0.001 * 1.5 * 30
            candidates.append(
                _candidate(
                    "unusual_pattern",
                    f"Review unusual consumption in the {room.name}",
                    f"The {room.name} used an unusual pattern around {ev.detected_at.strftime('%H:%M')} UTC. Check which appliance caused it.",
                    f"Isolation Forest anomaly (percentile {ev.anomaly_score or 0:.1f}).",
                    room.id,
                    saving,
                    tariff,
                    "medium",
                )
            )

    # 2) Night-time usage review.
    night_avg, day_avg = _night_vs_day(db, household_id, hs)
    if night_avg > 60 and day_avg > 0 and night_avg > day_avg * 0.35:
        excess = night_avg - day_avg * 0.35
        candidates.append(
            _candidate(
                "night_usage",
                "Review unusual night-time consumption",
                f"Night-time load averages {night_avg:.0f} W against {day_avg:.0f} W during the day. Check devices left running overnight.",
                f"Measured average power between {hs.night_start_hour:02d}:00 and {hs.night_end_hour:02d}:00 over the last 7 days.",
                None,
                excess * 0.001 * 8 * 30 * 0.5,
                tariff,
                "medium",
            )
        )

    # 3) Evening peak -> shift flexible activities.
    peak_rows = (
        db.query(EnergyReading.ts, EnergyReading.power_w)
        .filter(
            EnergyReading.household_id == household_id,
            EnergyReading.room_id.isnot(None),
            EnergyReading.ts >= since_7d,
        )
        .all()
    )
    if peak_rows:
        by_hour: dict[int, list[float]] = {}
        for ts, power in peak_rows:
            by_hour.setdefault(ts.hour, []).append(float(power))
        hourly_avg = {h: sum(v) / len(v) for h, v in by_hour.items() if v}
        overall = sum(sum(v) for v in by_hour.values()) / max(len(peak_rows), 1)
        if hourly_avg and overall > 0:
            peak_hour = max(hourly_avg, key=lambda h: hourly_avg[h])
            peak_avg = hourly_avg[peak_hour]
            if peak_avg > overall * 1.5 and peak_avg > 300:
                low_hour = min(hourly_avg, key=lambda h: hourly_avg[h])
                candidates.append(
                    _candidate(
                        "load_shift",
                        "Shift suitable high-energy activities to lower-consumption hours",
                        f"Your load peaks around {peak_hour:02d}:00 UTC ({peak_avg:.0f} W average) and is lowest around {low_hour:02d}:00 UTC ({hourly_avg[low_hour]:.0f} W). Run washing machines, water heaters and charging during low-load hours.",
                        "Peak-hour average power is more than 1.5x the overall daily average over the last 7 days.",
                        None,
                        (peak_avg - overall) * 0.001 * 2 * 30 * 0.25,
                        tariff,
                        "low",
                    )
                )

    # 4) Budget guidance from the monthly forecast.
    monthly = (
        db.query(EnergyPrediction)
        .filter(EnergyPrediction.household_id == household_id, EnergyPrediction.horizon == "monthly")
        .order_by(EnergyPrediction.created_at.desc())
        .first()
    )
    if monthly is not None and hs.monthly_budget > 0 and monthly.predicted_cost > hs.monthly_budget:
        over = monthly.predicted_cost - hs.monthly_budget
        over_kwh = over / tariff if tariff > 0 else 0.0
        candidates.append(
            _candidate(
                "budget",
                "Reduce usage to stay within your monthly budget",
                f"The next 30 days are forecast to cost about {monthly.predicted_cost:.0f}, which is {over:.0f} above your budget of {hs.monthly_budget:.0f}.",
                f"XGBoost-based forecast for the next 30 days ({monthly.predicted_kwh:.1f} kWh).",
                None,
                over_kwh,
                tariff,
                "high",
            )
        )

    # Ensure a baseline recommendation always exists for a household with data.
    if not candidates:
        total_week = (
            db.query(func.coalesce(func.sum(EnergyReading.energy_kwh), 0.0))
            .filter(EnergyReading.household_id == household_id, EnergyReading.room_id.isnot(None), EnergyReading.ts >= since_7d)
            .scalar()
            or 0.0
        )
        if float(total_week) > 0:
            candidates.append(
                _candidate(
                    "general_awareness",
                    "Keep tracking room-level usage to find savings",
                    "No specific waste pattern was detected in the last 7 days. Continue switching off appliances in rooms when you leave.",
                    f"Last 7 days room-level consumption was {float(total_week):.2f} kWh with no open wastage events.",
                    None,
                    float(total_week) * 0.05,
                    tariff,
                    "low",
                )
            )

    # Upsert candidates; retire stale active recommendations that no longer apply.
    now = utcnow()
    existing = (
        db.query(Recommendation)
        .filter(Recommendation.household_id == household_id, Recommendation.status == "active")
        .all()
    )
    existing_map = {(r.category, r.room_id, r.title): r for r in existing}
    kept: set[int] = set()
    demo_flag = bool(household.is_demo if is_demo is None else is_demo)
    for cand in candidates:
        key = (cand["category"], cand["room_id"], cand["title"])
        rec = existing_map.get(key)
        if rec is None:
            rec = Recommendation(household_id=household_id, generated_at=now, **cand, is_demo=demo_flag)
            db.add(rec)
            db.flush()
        else:
            for field, value in cand.items():
                setattr(rec, field, value)
            rec.generated_at = now
        kept.add(rec.id)
    for rec in existing:
        if rec.id not in kept:
            db.delete(rec)
    db.commit()
    return (
        db.query(Recommendation)
        .filter(Recommendation.household_id == household_id, Recommendation.status == "active")
        .order_by(Recommendation.estimated_saving_cost.desc())
        .all()
    )


def recommendation_payload(rec: Recommendation, room_name: str | None = None) -> dict[str, Any]:
    return {
        "id": rec.id,
        "household_id": rec.household_id,
        "room_id": rec.room_id,
        "room_name": room_name,
        "category": rec.category,
        "title": rec.title,
        "description": rec.description,
        "reason": rec.reason,
        "estimated_saving_kwh": rec.estimated_saving_kwh,
        "estimated_saving_cost": rec.estimated_saving_cost,
        "priority": rec.priority,
        "status": rec.status,
        "is_demo": rec.is_demo,
        "generated_at": rec.generated_at.isoformat(),
        "savings_note": SAVINGS_NOTE,
    }
