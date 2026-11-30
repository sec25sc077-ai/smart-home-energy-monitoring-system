"""WebSocket connection manager for live dashboard updates."""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger("trustnet.realtime")


class ConnectionManager:
    def __init__(self) -> None:
        self.active: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self.active.add(websocket)
        logger.info("Dashboard client connected (%d active)", len(self.active))

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            self.active.discard(websocket)
        logger.info("Dashboard client disconnected (%d active)", len(self.active))

    async def broadcast(self, event_type: str, payload: Any) -> None:
        if not self.active:
            return
        message = json.dumps(
            {
                "type": event_type,
                "data": payload,
                "sent_at": datetime.now(timezone.utc).isoformat(),
            },
            default=str,
        )
        async with self._lock:
            sockets = list(self.active)
        results = await asyncio.gather(
            *(socket.send_text(message) for socket in sockets), return_exceptions=True
        )
        for socket, result in zip(sockets, results):
            if isinstance(result, Exception):
                await self.disconnect(socket)


manager = ConnectionManager()
