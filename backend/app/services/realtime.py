"""WebSocket fan-out for live dashboard updates.

Events are JSON objects: {"type": "...", "household_id": <int|null>, "payload": {...}}.
Resident connections receive only their household's events; host connections
receive every household.
"""
from __future__ import annotations

import asyncio
import json
import logging
import threading
from dataclasses import dataclass
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger("smarthome.realtime")


@dataclass
class Connection:
    websocket: WebSocket
    household_id: int | None  # None = host (all households)
    role: str


class RealtimeHub:
    def __init__(self) -> None:
        self._connections: list[Connection] = []
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, websocket: WebSocket, household_id: int | None, role: str) -> None:
        await websocket.accept()
        with self._lock:
            self._connections.append(Connection(websocket=websocket, household_id=household_id, role=role))

    def disconnect(self, websocket: WebSocket) -> None:
        with self._lock:
            self._connections = [c for c in self._connections if c.websocket is not websocket]

    async def broadcast(self, event: dict[str, Any]) -> None:
        target_household = event.get("household_id")
        message = json.dumps(event, default=str)
        with self._lock:
            connections = list(self._connections)
        dead: list[WebSocket] = []
        for conn in connections:
            if conn.household_id is not None and target_household is not None and conn.household_id != target_household:
                continue
            try:
                await conn.websocket.send_text(message)
            except Exception:  # noqa: BLE001 - client vanished
                dead.append(conn.websocket)
        if dead:
            with self._lock:
                self._connections = [c for c in self._connections if c.websocket not in dead]

    def publish(self, event_type: str, household_id: int | None, payload: dict[str, Any]) -> None:
        """Thread-safe publish from sync code (simulation, MQTT thread, ingest)."""
        event = {"type": event_type, "household_id": household_id, "payload": payload}
        loop = self._loop
        if loop is None or not loop.is_running():
            return
        try:
            asyncio.run_coroutine_threadsafe(self.broadcast(event), loop)
        except Exception:  # noqa: BLE001
            logger.debug("Could not schedule realtime event %s", event_type)

    @property
    def connection_count(self) -> int:
        with self._lock:
            return len(self._connections)


hub = RealtimeHub()


def publish(event_type: str, household_id: int | None, payload: dict[str, Any]) -> None:
    hub.publish(event_type, household_id, payload)
