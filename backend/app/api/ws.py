from __future__ import annotations

import json
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.database.db import SessionLocal
from app.services.analysis import dashboard_summary
from app.services.realtime import manager
from app.services.simulation import engine

logger = logging.getLogger("trustnet.ws")
router = APIRouter()


@router.websocket("/ws/dashboard")
async def dashboard_socket(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        with SessionLocal() as db:
            summary = dashboard_summary(db)
        await websocket.send_text(
            json.dumps(
                {
                    "type": "connected",
                    "data": {
                        "summary": summary.get("totals", {}),
                        "simulation": engine.status(),
                        "server_time": datetime.now(timezone.utc).isoformat(),
                    },
                    "sent_at": datetime.now(timezone.utc).isoformat(),
                },
                default=str,
            )
        )
        while True:
            message = await websocket.receive_text()
            if message == "ping":
                await websocket.send_text(
                    json.dumps({"type": "pong", "sent_at": datetime.now(timezone.utc).isoformat()})
                )
    except WebSocketDisconnect:
        await manager.disconnect(websocket)
    except Exception as exc:  # pragma: no cover - transport level
        logger.warning("WebSocket error: %s", exc)
        await manager.disconnect(websocket)
