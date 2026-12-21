"""Analytics APIs for residents (own household)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.security import require_resident
from app.database.db import get_db
from app.models import Household, Recommendation, Room, User, WastageEvent
from app.services import analytics, recommendations

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _household(db: Session, user: User) -> Household:
    household = db.get(Household, user.household_id)
    if household is None:
        raise HTTPException(status_code=404, detail="Household not found")
    return household


@router.get("/consumption")
def consumption(
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    household = _household(db, user)
    bundle = analytics.analytics_bundle(db, household, range_key, date_from, date_to)
    return {
        "household": bundle["household"],
        "range": bundle["range"],
        "currency": bundle["currency"],
        "tariff_rate": bundle["tariff_rate"],
        "summary": bundle["summary"],
        "consumption": bundle["consumption"],
        "cost_trend": bundle["cost_trend"],
        "room_comparison": bundle["room_comparison"],
        "individual_comparison": bundle["individual_comparison"],
        "attribution_breakdown": bundle["attribution_breakdown"],
        "distribution": bundle["distribution"],
    }


@router.get("/predictions")
def predictions(
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    household = _household(db, user)
    bundle = analytics.analytics_bundle(db, household, "30d")
    return {
        "household": bundle["household"],
        "currency": bundle["currency"],
        **bundle["predicted_vs_actual"],
        "predictions": bundle["predictions"],
    }


@router.get("/wastage")
def wastage(
    range_key: str = Query("30d", alias="range"),
    date_from: str | None = None,
    date_to: str | None = None,
    user: User = Depends(require_resident),
    db: Session = Depends(get_db),
):
    household = _household(db, user)
    events = analytics.wastage_list(db, household.id, range_key=range_key)
    bundle = analytics.analytics_bundle(db, household, range_key, date_from, date_to)
    open_count = db.query(WastageEvent).filter(WastageEvent.household_id == household.id, WastageEvent.status == "open").count()
    return {
        "household": {"id": household.id, "name": household.name, "is_demo": household.is_demo},
        "range": bundle["range"],
        "open_count": int(open_count),
        "wastage_over_time": bundle["wastage_over_time"],
        "events": events,
        "detection_note": (
            "Wastage is flagged when a room is unoccupied and consumption stays above the room threshold "
            "(household threshold + appliance allowance) for the configured duration, or when the Isolation "
            "Forest model finds an unusual pattern. Each event lists its trigger: rule, ml or combined."
        ),
    }


@router.get("/recommendations")
def analytics_recommendations(user: User = Depends(require_resident), db: Session = Depends(get_db)):
    household = _household(db, user)
    items = db.query(Recommendation).filter(Recommendation.household_id == household.id, Recommendation.status == "active").order_by(Recommendation.estimated_saving_cost.desc()).all()
    if not items:
        items = recommendations.generate_recommendations(db, household.id)
    rooms = {r.id: r.name for r in db.query(Room).filter(Room.household_id == household.id).all()}
    return {
        "household": {"id": household.id, "name": household.name},
        "count": len(items),
        "estimated_monthly_saving_kwh": round(sum(i.estimated_saving_kwh for i in items), 2),
        "estimated_monthly_saving_cost": round(sum(i.estimated_saving_cost for i in items), 2),
        "savings_note": recommendations.SAVINGS_NOTE,
        "recommendations": [recommendations.recommendation_payload(i, rooms.get(i.room_id)) for i in items],
    }
