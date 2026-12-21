"""MQTT subscriber bridging ESP32 topics to the common ingestion pipeline.

Topic structure (prefix defaults to 'home'):
  home/{household_id}/room/{room_id}/energy
  home/{household_id}/room/{room_id}/occupancy
  home/{household_id}/room/{room_id}/ble
  home/{household_id}/device/{device_id}/status
  home/{household_id}/main/energy

Payloads are JSON. The device must be registered to the household in the host
portal. Incoming messages are validated, stored and scored exactly like REST
ingestions. The bridge runs in a background thread and never crashes the API.
"""
from __future__ import annotations

import json
import logging
import threading
from types import SimpleNamespace
from typing import Any

from app.config import settings
from app.database.db import SessionLocal
from app.schemas.schemas import BLEEventIn, DeviceStatusIn, EnergyReadingIn, OccupancyEventIn
from app.services import ingest

logger = logging.getLogger("smarthome.mqtt")

_client: Any = None
_thread_started = False


def _parse_payload(raw: bytes) -> dict[str, Any] | None:
    try:
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("payload is not an object")
        data.pop("source", None)  # hardware bridge always stores source='hardware'
        return data
    except Exception:  # noqa: BLE001
        logger.warning("MQTT message ignored: invalid JSON payload")
        return None


def _topic_prefix() -> str:
    return settings.mqtt_topic_prefix.strip("/")


def _split_topic(topic: str) -> list[str]:
    return [part for part in topic.split("/") if part != ""]


def handle_message(topic: str, raw: bytes) -> str:
    """Process one MQTT message. Returns a short status string for logging/tests."""
    prefix = _topic_prefix()
    parts = _split_topic(topic)
    if len(parts) < 5 or parts[0] != prefix:
        return "ignored:unknown_topic"
    try:
        household_id = int(parts[1])
    except ValueError:
        return "ignored:bad_household"
    data = _parse_payload(raw)
    if data is None:
        return "ignored:bad_payload"

    db = SessionLocal()
    try:
        kind = parts[2]
        if kind == "room" and len(parts) >= 5:
            try:
                room_id = int(parts[3])
            except ValueError:
                return "ignored:bad_room"
            stream = parts[4]
            if stream == "energy":
                data.setdefault("household_id", household_id)
                data["room_id"] = room_id
                try:
                    payload = EnergyReadingIn(**data)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Invalid energy payload on %s: %s", topic, exc)
                    return "rejected:validation"
                result = ingest.ingest_energy_reading(db, payload, source_override="hardware")
                return f"{result['status']}:reading={result.get('reading_id')}"
            if stream == "occupancy":
                data["room_id"] = room_id
                data.setdefault("device_id", "")
                try:
                    payload = OccupancyEventIn(**data)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Invalid occupancy payload on %s: %s", topic, exc)
                    return "rejected:validation"
                result = ingest.ingest_occupancy_event(db, payload, source_override="hardware")
                return f"{result['status']}:occupancy={result.get('occupancy_status')}"
            if stream == "ble":
                data["room_id"] = room_id
                try:
                    payload = BLEEventIn(**data)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Invalid BLE payload on %s: %s", topic, exc)
                    return "rejected:validation"
                result = ingest.ingest_ble_event(db, payload, source_override="hardware")
                return f"{result['status']}:identified={result.get('identified')}"
        elif kind == "main" and len(parts) >= 4 and parts[3] == "energy":
            data.setdefault("household_id", household_id)
            data["room_id"] = None
            try:
                payload = EnergyReadingIn(**data)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Invalid main energy payload on %s: %s", topic, exc)
                return "rejected:validation"
            result = ingest.ingest_energy_reading(db, payload, source_override="hardware")
            return f"{result['status']}:reading={result.get('reading_id')}"
        elif kind == "device" and len(parts) >= 5 and parts[4] == "status":
            data["device_id"] = parts[3]
            try:
                payload = DeviceStatusIn(**data)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Invalid device status payload on %s: %s", topic, exc)
                return "rejected:validation"
            result = ingest.ingest_device_status(db, payload, source_override="hardware")
            return f"{result['status']}:device={result.get('device_status')}"
        return "ignored:unknown_topic"
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        logger.warning("MQTT ingestion failed on %s: %s", topic, exc)
        return "error"
    finally:
        db.close()


def _on_connect(client, userdata, flags, reason_code, properties=None):  # noqa: ANN001
    if reason_code == 0 or str(reason_code) == "Success":
        prefix = _topic_prefix()
        topics = [
            f"{prefix}/+/main/energy",
            f"{prefix}/+/room/+/energy",
            f"{prefix}/+/room/+/occupancy",
            f"{prefix}/+/room/+/ble",
            f"{prefix}/+/device/+/status",
        ]
        for topic in topics:
            client.subscribe(topic, qos=1)
        logger.info("MQTT connected; subscribed to %s", topics)
    else:
        logger.error("MQTT connection refused: %s", reason_code)


def _on_message(client, userdata, message):  # noqa: ANN001
    status = handle_message(message.topic, message.payload)
    logger.debug("MQTT %s -> %s", message.topic, status)


def _on_disconnect(client, userdata, flags, reason_code, properties=None):  # noqa: ANN001
    logger.warning("MQTT disconnected (%s); will reconnect automatically", reason_code)


def start_mqtt() -> bool:
    """Start the MQTT bridge thread when configured. Safe to call once."""
    global _client, _thread_started
    if not settings.mqtt_enabled or _thread_started:
        return False
    try:
        import paho.mqtt.client as mqtt

        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"smarthome-backend-{id(object()) % 100000}", clean_session=True)
        if settings.mqtt_username:
            client.username_pw_set(settings.mqtt_username, settings.mqtt_password)
        client.on_connect = _on_connect
        client.on_message = _on_message
        client.on_disconnect = _on_disconnect
        host = settings.mqtt_broker_url
        port = 1883
        if "://" in host:
            scheme, rest = host.split("://", 1)
            host = rest
            port = 8883 if scheme.startswith("mqtts") or scheme.startswith("ssl") else 1883
        if ":" in host:
            host, port_text = host.rsplit(":", 1)
            try:
                port = int(port_text)
            except ValueError:
                pass
        host = host.split("/")[0]
        client.connect_async(host, port, keepalive=60)
        client.loop_start()
        _client = client
        _thread_started = True
        logger.info("MQTT bridge connecting to %s:%s", host, port)
        return True
    except Exception:  # noqa: BLE001
        logger.exception("Could not start MQTT bridge (continuing without MQTT)")
        return False


def stop_mqtt() -> None:
    global _client, _thread_started
    if _client is not None:
        try:
            _client.loop_stop()
            _client.disconnect()
        except Exception:  # noqa: BLE001
            pass
    _client = None
    _thread_started = False


def mqtt_status() -> dict[str, Any]:
    return {
        "enabled": settings.mqtt_enabled,
        "configured": bool(settings.mqtt_broker_url),
        "broker": settings.mqtt_broker_url or None,
        "topic_prefix": _topic_prefix(),
        "running": _thread_started,
        "connected": bool(_client is not None and getattr(_client, "is_connected", lambda: False)()),
    }
