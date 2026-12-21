#!/usr/bin/env python3
"""WattWise edge gateway: MQTT -> local SQLite buffer -> backend REST ingestion.

Runs on a Raspberry Pi, mini-PC or ESP32 gateway host on the home network:

  1. Subscribes to the local/home MQTT broker (topics documented in iot/mqtt/README.md).
  2. Converts each topic into the matching backend payload and POSTs it to the
     FastAPI ingestion endpoints with the `X-IoT-Key` header.
  3. If the internet link is down (or the backend is unreachable), the reading is
     stored in a local SQLite outbox and retried in order until it succeeds.
  4. Logs every successful flush: "last successful sync <UTC time>".

Install (on the gateway device):
    pip install -r iot/gateway/requirements.txt
Run:
    python iot/gateway/gateway.py \
        --broker 127.0.0.1 --port 1883 \
        --api-base https://smart-home-energy-api.onrender.com \
        --api-key "$IOT_API_KEY" \
        --buffer gateway_outbox.db

Notes:
  • Use EITHER this gateway (backend MQTT_ENABLED=false) OR the backend's built-in
    MQTT bridge (backend MQTT_ENABLED=true). Both write hardware readings with
    source="hardware"; run only one of them to avoid duplicate ingestion.
  • Topic payloads are validated by the backend. Invalid messages are logged and
    are NOT queued forever for a 4xx response.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import signal
import sqlite3
import sys
import threading
import time
from datetime import datetime, timezone
from typing import Any

import requests

try:
    import paho.mqtt.client as mqtt
except ImportError:  # pragma: no cover
    print("paho-mqtt is required: pip install -r iot/gateway/requirements.txt", file=sys.stderr)
    raise

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("wattwise-gateway")

ROOM_RE = re.compile(r"^home/(\d+)/room/(\d+)/(energy|occupancy|ble)$")
MAIN_RE = re.compile(r"^home/(\d+)/main/energy$")
STATUS_RE = re.compile(r"^home/(\d+)/device/([^/]+)/status$")
STREAM_ENDPOINT = {"energy": "/iot/energy-reading", "occupancy": "/iot/occupancy-event", "ble": "/iot/ble-event"}


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


class Outbox:
    """Durable FIFO queue of backend submissions stored in SQLite."""

    def __init__(self, path: str) -> None:
        self.path = path
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS outbox (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                endpoint TEXT NOT NULL,
                payload TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                last_error TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        self._conn.commit()

    def add(self, endpoint: str, payload: dict[str, Any], error: str | None = None) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO outbox(endpoint, payload, attempts, last_error, created_at) VALUES (?, ?, 0, ?, ?)",
                (endpoint, json.dumps(payload), (error or "")[:400], utc_now()),
            )
            self._conn.commit()

    def pending(self, limit: int = 50) -> list[tuple[int, str, dict[str, Any]]]:
        with self._lock:
            rows = self._conn.execute("SELECT id, endpoint, payload FROM outbox ORDER BY id ASC LIMIT ?", (limit,)).fetchall()
        return [(row[0], row[1], json.loads(row[2])) for row in rows]

    def count(self) -> int:
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) FROM outbox").fetchone()[0])

    def remove(self, row_id: int) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM outbox WHERE id = ?", (row_id,))
            self._conn.commit()

    def mark_failed(self, row_id: int, error: str) -> None:
        with self._lock:
            self._conn.execute("UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?", (error[:400], row_id))
            self._conn.commit()


class Gateway:
    def __init__(self, api_base: str, api_key: str, outbox: Outbox, timeout: float = 8.0) -> None:
        self.api_base = api_base.rstrip("/")
        self.api_key = api_key
        self.outbox = outbox
        self.timeout = timeout
        self.session = requests.Session()
        self.last_sync: str | None = None
        self._flush_lock = threading.Lock()
        self._stop = threading.Event()

    # -------------------------- topic translation -------------------------- #
    def translate(self, topic: str, raw_payload: bytes) -> tuple[str, dict[str, Any]] | None:
        """Return (endpoint, payload) for a supported MQTT topic, or None to ignore."""
        try:
            data = json.loads(raw_payload.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("payload is not a JSON object")
        except Exception as exc:  # noqa: BLE001
            log.warning("Ignoring %s: invalid JSON (%s)", topic, exc)
            return None
        data.pop("source", None)  # hardware bridge always stores source="hardware"

        match = ROOM_RE.match(topic)
        if match:
            household_id, room_id, stream = int(match.group(1)), int(match.group(2)), match.group(3)
            data["room_id"] = room_id
            if stream == "energy":
                data["household_id"] = household_id
            elif stream == "occupancy":
                data.setdefault("device_id", "")
            return STREAM_ENDPOINT[stream], data

        match = MAIN_RE.match(topic)
        if match:
            data["household_id"] = int(match.group(1))
            data["room_id"] = None
            return "/iot/energy-reading", data

        match = STATUS_RE.match(topic)
        if match:
            data["device_id"] = match.group(2)
            return "/iot/device-status", data

        log.debug("Ignoring unsupported topic %s", topic)
        return None

    # ------------------------------ delivery ------------------------------- #
    def post(self, endpoint: str, payload: dict[str, Any]) -> tuple[bool, str]:
        """POST once. Returns (accepted, error). Permanent 4xx errors are not queued."""
        try:
            response = self.session.post(
                f"{self.api_base}{endpoint}",
                json=payload,
                headers={"X-IoT-Key": self.api_key, "Content-Type": "application/json"},
                timeout=self.timeout,
            )
        except requests.RequestException as exc:
            return False, f"network: {exc.__class__.__name__}: {exc}"
        if 200 <= response.status_code < 300:
            self.last_sync = utc_now()
            return True, ""
        detail = response.text[:300]
        if 400 <= response.status_code < 500:
            # Validation/auth problem: retrying the same payload will never succeed.
            log.error("Rejected by backend (%s) %s: %s", response.status_code, endpoint, detail)
            return True, ""
        return False, f"http {response.status_code}: {detail}"

    def handle_message(self, topic: str, raw_payload: bytes) -> None:
        translated = self.translate(topic, raw_payload)
        if translated is None:
            return
        endpoint, payload = translated
        ok, error = self.post(endpoint, payload)
        if not ok:
            self.outbox.add(endpoint, payload, error)
            log.warning("Backend unreachable (%s). Buffered %s; %d row(s) pending.", error, endpoint, self.outbox.count())

    def flush(self) -> None:
        if not self._flush_lock.acquire(blocking=False):
            return
        try:
            rows = self.outbox.pending(limit=100)
            if not rows:
                return
            sent = 0
            for row_id, endpoint, payload in rows:
                ok, error = self.post(endpoint, payload)
                if ok:
                    self.outbox.remove(row_id)
                    sent += 1
                else:
                    self.outbox.mark_failed(row_id, error)
                    log.info("Sync paused: %s (%d still buffered)", error, self.outbox.count())
                    break
            if sent:
                log.info("Synced %d buffered reading(s). Last successful sync: %s. Pending: %d", sent, self.last_sync, self.outbox.count())
        finally:
            self._flush_lock.release()


def main() -> int:
    parser = argparse.ArgumentParser(description="WattWise edge gateway (MQTT -> buffered REST ingestion)")
    parser.add_argument("--broker", default=os.getenv("MQTT_BROKER", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("MQTT_PORT", "1883")))
    parser.add_argument("--username", default=os.getenv("MQTT_USERNAME", ""))
    parser.add_argument("--password", default=os.getenv("MQTT_PASSWORD", ""))
    parser.add_argument("--topic-filter", default=os.getenv("MQTT_TOPIC_FILTER", "home/#"))
    parser.add_argument("--api-base", default=os.getenv("API_BASE", "http://127.0.0.1:8012"))
    parser.add_argument("--api-key", default=os.getenv("IOT_API_KEY", ""))
    parser.add_argument("--buffer", default=os.getenv("GATEWAY_BUFFER", "gateway_outbox.db"))
    parser.add_argument("--flush-interval", type=float, default=float(os.getenv("FLUSH_INTERVAL_SECONDS", "15")))
    args = parser.parse_args()

    if not args.api_key:
        log.warning("IOT_API_KEY is empty. Production backends reject ingestion without it.")

    outbox = Outbox(args.buffer)
    gateway = Gateway(args.api_base, args.api_key, outbox)

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="wattwise-edge-gateway", clean_session=True)
    if args.username:
        client.username_pw_set(args.username, args.password)

    def on_connect(cl, userdata, flags, reason_code, properties=None):  # noqa: ANN001
        if reason_code == 0 or str(reason_code) == "Success":
            cl.subscribe(args.topic_filter, qos=1)
            log.info("Connected to MQTT %s:%s, subscribed to %s", args.broker, args.port, args.topic_filter)
        else:
            log.error("MQTT connection refused: %s", reason_code)

    def on_message(cl, userdata, message):  # noqa: ANN001
        gateway.handle_message(message.topic, message.payload)

    def on_disconnect(cl, userdata, flags, reason_code, properties=None):  # noqa: ANN001
        log.warning("MQTT disconnected (%s); paho will reconnect automatically", reason_code)

    client.on_connect = on_connect
    client.on_message = on_message
    client.on_disconnect = on_disconnect
    client.reconnect_delay_set(min_delay=2, max_delay=30)
    client.connect_async(args.broker, args.port, keepalive=60)
    client.loop_start()

    def stop(*_args):  # noqa: ANN001
        gateway._stop.set()

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    log.info("Gateway started. API: %s. Buffer: %s (%d pending row(s) at startup)", args.api_base, args.buffer, outbox.count())
    try:
        while not gateway._stop.is_set():
            gateway.flush()
            gateway._stop.wait(args.flush_interval)
    finally:
        client.loop_stop()
        client.disconnect()
        log.info("Gateway stopped. Last successful sync: %s. Pending rows kept in %s: %d", gateway.last_sync, args.buffer, outbox.count())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
