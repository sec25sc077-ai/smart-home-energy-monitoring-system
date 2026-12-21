"""WebSocket endpoint for real-time dashboard updates."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.core.security import decode_token, user_role_name
from app.database.db import SessionLocal
from app.models import User
from app.services.realtime import hub

logger = logging.getLogger("smarthome.ws")
router = APIRouter(tags=["realtime"])


def _authorize(token: str | None) -> tuple[int | None, str] | None:
    if not token:
        return None
    try:
        payload = decode_token(token)
    except Exception:  # noqa: BLE001
        return None
    if payload.get("scope") != "session":
        return None
    db = SessionLocal()
    try:
        user = db.get(User, int(payload.get("sub", 0)))
        if user is None or not user.is_active or user.email_verified_at is None:
            return None
        role = user_role_name(user)
        if role == "host":
            return None, "host"
        if role == "resident" and user.household_id is not None:
            return user.household_id, "resident"
        return None
    finally:
        db.close()


@router.websocket("/ws/updates")
async def websocket_updates(websocket: WebSocket, token: str | None = Query(default=None)):
    auth = _authorize(token)
    if auth is None:
        await websocket.close(code=4401)
        return
    household_id, role = auth
    await hub.connect(websocket, household_id, role)
    try:
        await websocket.send_json({"type": "connected", "payload": {"role": role, "household_id": household_id}})
        while True:
            text = await websocket.receive_text()
            if text == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        logger.debug("WebSocket closed unexpectedly")
    finally:
        hub.disconnect(websocket)
