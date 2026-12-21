"""IoT ingestion REST endpoints. Used by the edge gateway, tests and scripts.

Authentication: header `X-IoT-Key` matching IOT_API_KEY (required in production),
or a host bearer token. In development, when IOT_API_KEY is unset, calls are
accepted so local devices and demos work out of the box.
"""
from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from app.config import settings
from app.core.security import bearer_scheme, client_ip, decode_token, user_role_name
from app.database.db import get_db
from app.models import User
from app.schemas.schemas import BLEEventIn, DeviceStatusIn, EnergyReadingIn, OccupancyEventIn
from app.services import ingest

router = APIRouter(prefix="/iot", tags=["iot"])


def require_iot_access(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> str:
    supplied = request.headers.get("x-iot-key", "")
    if settings.iot_api_key:
        if supplied and hmac.compare_digest(supplied, settings.iot_api_key):
            return "iot_key"
        if credentials and credentials.credentials:
            try:
                payload = decode_token(credentials.credentials)
                if payload.get("scope") == "session":
                    user = db.get(User, int(payload["sub"]))
                    if user is not None and user.is_active and user_role_name(user) == "host":
                        return "host"
            except HTTPException:
                pass
        raise HTTPException(status_code=401, detail="A valid X-IoT-Key header is required for IoT ingestion.")
    if settings.is_production:
        raise HTTPException(status_code=503, detail="IoT ingestion is not configured. Set IOT_API_KEY on the server.")
    return "development_open"


@router.post("/energy-reading", status_code=201)
def post_energy_reading(payload: EnergyReadingIn, _access: str = Depends(require_iot_access), db: Session = Depends(get_db)):
    result = ingest.ingest_energy_reading(db, payload, source_override="hardware")
    return result


@router.post("/occupancy-event", status_code=201)
def post_occupancy_event(payload: OccupancyEventIn, _access: str = Depends(require_iot_access), db: Session = Depends(get_db)):
    return ingest.ingest_occupancy_event(db, payload, source_override="hardware")


@router.post("/ble-event", status_code=201)
def post_ble_event(payload: BLEEventIn, _access: str = Depends(require_iot_access), db: Session = Depends(get_db)):
    return ingest.ingest_ble_event(db, payload, source_override="hardware")


@router.post("/device-status", status_code=201)
def post_device_status(payload: DeviceStatusIn, _access: str = Depends(require_iot_access), db: Session = Depends(get_db)):
    return ingest.ingest_device_status(db, payload, source_override="hardware")
