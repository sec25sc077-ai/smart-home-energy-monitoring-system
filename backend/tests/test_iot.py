"""IoT ingestion tests: readings, validation, duplicates, occupancy, BLE, devices."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy.orm import Session

from app.database.db import SessionLocal
from app.models import ESP32Device, Household, Notification, Room, WastageEvent, Wearable, utcnow
from app.services import simulation


def _demo_context():
    db = SessionLocal()
    try:
        household = db.query(Household).filter(Household.name == "Demo Smart Home").first()
        assert household is not None
        room = db.query(Room).filter(Room.household_id == household.id, Room.room_type == "living").first()
        device = db.query(ESP32Device).filter(ESP32Device.room_id == room.id).first()
        main = db.query(ESP32Device).filter(ESP32Device.household_id == household.id, ESP32Device.device_type == "main_meter").first()
        wearable = db.query(Wearable).filter(Wearable.household_id == household.id).first()
        return {
            "household_id": household.id,
            "room_id": room.id,
            "device_id": device.device_id,
            "main_device_id": main.device_id,
            "wearable_id": wearable.wearable_id,
            "resident_id": wearable.resident_id,
        }
    finally:
        db.close()


def _online(client, host_headers, device_id):
    r = client.post("/iot/device-status", json={"device_id": device_id, "status": "online", "firmware_version": "1.0.0"}, headers=host_headers)
    assert r.status_code == 201, r.text
    return r


def test_energy_reading_ingest_validation_and_dedup(client, host_headers):
    ctx = _demo_context()
    _online(client, host_headers, ctx["device_id"])

    now = utcnow()
    payload = {
        "device_id": ctx["device_id"],
        "room_id": ctx["room_id"],
        "ts": now.isoformat(),
        "voltage": 231.5,
        "current": 0.65,
        "power": 150.0,
        "energy_kwh": 0.012,
        "frequency": 50.0,
        "power_factor": 0.95,
    }
    r = client.post("/iot/energy-reading", json=payload)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "stored"
    assert body["source"] == "hardware"
    assert body["is_demo"] is False

    # Exact duplicate is ignored.
    dup = client.post("/iot/energy-reading", json=payload)
    assert dup.status_code == 201
    assert dup.json()["status"] == "duplicate"

    # Negative / non-physical values are rejected.
    assert client.post("/iot/energy-reading", json={**payload, "ts": (now + timedelta(seconds=1)).isoformat(), "power": -5}).status_code == 422
    assert client.post("/iot/energy-reading", json={**payload, "ts": (now + timedelta(seconds=1)).isoformat(), "voltage": 999999}).status_code == 422
    assert client.post("/iot/energy-reading", json={**payload, "ts": (now + timedelta(seconds=1)).isoformat(), "power": 0, "voltage": 0, "current": 0, "energy_kwh": 0}).status_code == 422

    # Unknown device.
    assert client.post("/iot/energy-reading", json={**payload, "device_id": "ESP32-UNKNOWN"}).status_code == 404

    # Wrong room for the device.
    assert client.post("/iot/energy-reading", json={**payload, "ts": (now + timedelta(seconds=2)).isoformat(), "room_id": ctx["room_id"] + 999}).status_code == 422

    # Future timestamp is rejected.
    future = client.post("/iot/energy-reading", json={**payload, "ts": (now + timedelta(minutes=30)).isoformat()})
    assert future.status_code == 422
    assert "future" in future.json()["detail"].lower()

    # Delayed (buffered) reading from 2 hours ago is accepted; one older than 7 days is rejected.
    delayed = client.post("/iot/energy-reading", json={**payload, "ts": (now - timedelta(hours=2)).isoformat(), "power": 120.0})
    assert delayed.status_code == 201 and delayed.json()["status"] == "stored"
    too_old = client.post("/iot/energy-reading", json={**payload, "ts": (now - timedelta(days=9)).isoformat()})
    assert too_old.status_code == 422

    # Power-only reading derives interval energy from the time gap.
    derived = client.post("/iot/energy-reading", json={**payload, "ts": (now + timedelta(seconds=30)).isoformat(), "power": 200.0, "energy_kwh": 0})
    assert derived.status_code == 201
    assert derived.json()["energy_kwh"] > 0


def test_device_offline_rejects_readings_and_creates_alert(client, host_headers):
    ctx = _demo_context()
    _online(client, host_headers, ctx["device_id"])
    off = client.post("/iot/device-status", json={"device_id": ctx["device_id"], "status": "offline"}, headers=host_headers)
    assert off.status_code == 201
    assert off.json()["device_status"] == "offline"

    blocked = client.post("/iot/energy-reading", json={"device_id": ctx["device_id"], "room_id": ctx["room_id"], "power": 100.0})
    assert blocked.status_code == 409
    assert "offline" in blocked.json()["detail"].lower()

    db = SessionLocal()
    try:
        alert = (
            db.query(Notification)
            .filter(Notification.household_id == ctx["household_id"], Notification.alert_type == "device_offline")
            .order_by(Notification.id.desc())
            .first()
        )
        assert alert is not None
        assert alert.severity == "high"
        # Email is not claimed as sent when no provider is configured.
        assert alert.email_status in ("not_configured", "skipped")
    finally:
        db.close()

    # Reconnect and send again.
    _online(client, host_headers, ctx["device_id"])
    ok = client.post("/iot/energy-reading", json={"device_id": ctx["device_id"], "room_id": ctx["room_id"], "power": 90.0})
    assert ok.status_code == 201


def test_occupancy_and_ble_identification(client, host_headers):
    ctx = _demo_context()
    _online(client, host_headers, ctx["device_id"])
    now = utcnow()

    # Motion -> occupied.
    r = client.post("/iot/occupancy-event", json={"room_id": ctx["room_id"], "device_id": ctx["device_id"], "state": "motion", "ts": now.isoformat()})
    assert r.status_code == 201, r.text
    assert r.json()["occupancy_status"] == "occupied"

    # PIR "clear" does not immediately empty the room (timeout state machine).
    r = client.post("/iot/occupancy-event", json={"room_id": ctx["room_id"], "device_id": ctx["device_id"], "state": "clear", "ts": (now + timedelta(seconds=1)).isoformat()})
    assert r.status_code == 201
    assert r.json()["occupancy_status"] == "occupied"

    # Explicit uncertain / unoccupied states from a gateway state machine are accepted.
    r = client.post("/iot/occupancy-event", json={"room_id": ctx["room_id"], "device_id": ctx["device_id"], "state": "unoccupied", "ts": (now + timedelta(seconds=2)).isoformat()})
    assert r.json()["occupancy_status"] == "unoccupied"

    # Invalid state is rejected.
    assert client.post("/iot/occupancy-event", json={"room_id": ctx["room_id"], "state": "dancing"}).status_code == 422

    # Unknown wearable -> event stored but NOT identified (no invented identity).
    unknown = client.post("/iot/ble-event", json={"room_id": ctx["room_id"], "wearable_id": "BLE-UNKNOWN-999", "rssi": -61, "ts": (now + timedelta(seconds=3)).isoformat()})
    assert unknown.status_code == 201
    assert unknown.json()["identified"] is False
    assert unknown.json()["resident_id"] is None

    # Known wearable -> identified, room becomes occupied.
    known = client.post("/iot/ble-event", json={"room_id": ctx["room_id"], "wearable_id": ctx["wearable_id"], "rssi": -58, "ts": (now + timedelta(seconds=4)).isoformat()})
    assert known.status_code == 201, known.text
    assert known.json()["identified"] is True
    assert known.json()["resident_id"] == ctx["resident_id"]

    # Invalid RSSI is rejected.
    assert client.post("/iot/ble-event", json={"room_id": ctx["room_id"], "wearable_id": ctx["wearable_id"], "rssi": 50}).status_code == 422


def test_multiple_rooms_report_simultaneously(client, host_headers):
    db = SessionLocal()
    try:
        household = db.query(Household).filter(Household.name == "Demo Smart Home").first()
        rows = (
            db.query(Room.id, ESP32Device.device_id)
            .join(ESP32Device, ESP32Device.room_id == Room.id)
            .filter(Room.household_id == household.id)
            .limit(3)
            .all()
        )
    finally:
        db.close()
    now = utcnow()
    results = []
    for index, (room_id, device_id) in enumerate(rows):
        _online(client, host_headers, device_id)
        r = client.post("/iot/energy-reading", json={"device_id": device_id, "room_id": room_id, "ts": (now + timedelta(seconds=index)).isoformat(), "power": 150 + index * 40, "energy_kwh": 0.01})
        results.append(r)
    assert all(r.status_code == 201 and r.json()["status"] == "stored" or r.json()["status"] == "duplicate" for r in results)
    room_ids = {r.json()["room_id"] for r in results}
    assert len(room_ids) == len(rows)


def test_simulation_controls_generate_labelled_demo_data(client, host_headers):
    db = SessionLocal()
    try:
        household = db.query(Household).filter(Household.name == "Demo Smart Home").first()
        household.simulation_status = "stopped"
        db.commit()
        room = db.query(Room).filter(Room.household_id == household.id, Room.room_type == "study").first()
        device = db.query(ESP32Device).filter(ESP32Device.room_id == room.id).first()
        device.status = "online"
        db.commit()
        hid, room_id, device_id = household.id, room.id, device.device_id
    finally:
        db.close()

    start = client.post("/simulation/start", json={"household_id": hid}, headers=host_headers)
    assert start.status_code == 200, start.text

    # Run simulation cycles directly (the background loop is disabled in tests).
    for _ in range(5):
        simulation.run_simulation_cycle()

    status = client.get(f"/simulation/status?household_id={hid}", headers=host_headers)
    assert status.status_code == 200
    assert status.json()["status"] == "running"
    assert status.json()["tick"] >= 5

    # Latest room readings are demo-flagged.
    db = SessionLocal()
    try:
        from app.models import EnergyReading

        latest = (
            db.query(EnergyReading)
            .filter(
                EnergyReading.household_id == hid,
                EnergyReading.room_id.isnot(None),
                EnergyReading.is_demo.is_(True),
                EnergyReading.ts >= utcnow() - timedelta(minutes=3),
            )
            .order_by(EnergyReading.ts.desc())
            .first()
        )
        assert latest is not None
        assert latest.is_demo is True
        assert latest.source == "simulation"
    finally:
        db.close()

    # Trigger a sample wastage event -> stored, alert created, alert email status honest.
    trig = client.post("/simulation/trigger-wastage", json={"household_id": hid, "room_id": room_id, "power_w": 900}, headers=host_headers)
    assert trig.status_code == 200, trig.text
    event_id = trig.json()["event_id"]
    db = SessionLocal()
    try:
        event = db.get(WastageEvent, event_id)
        assert event is not None and event.is_demo is True and event.power_w == 900.0
        alert = db.query(Notification).filter(Notification.household_id == hid, Notification.alert_type == "unoccupied_room_consumption").order_by(Notification.id.desc()).first()
        assert alert is not None
        assert alert.email_status in ("not_configured", "skipped", "failed", "sent")
    finally:
        db.close()

    # Pause and disconnect controls.
    assert client.post("/simulation/pause", json={"household_id": hid}, headers=host_headers).json()["status"] == "paused"
    disc = client.post("/simulation/disconnect", json={"household_id": hid, "device_id": device_id, "offline": True}, headers=host_headers)
    assert disc.status_code == 200 and disc.json()["status"] == "offline"
    reconn = client.post("/simulation/disconnect", json={"household_id": hid, "device_id": device_id, "offline": False}, headers=host_headers)
    assert reconn.status_code == 200 and reconn.json()["status"] == "online"

    # Moving a resident and setting occupancy.
    res = client.get(f"/simulation/status?household_id={hid}", headers=host_headers).json()["residents"]
    assert res
    move = client.post("/simulation/resident-move", json={"household_id": hid, "resident_id": res[0]["id"], "room_id": room_id}, headers=host_headers)
    assert move.status_code == 200 and move.json()["room_id"] == room_id
    occ = client.post("/simulation/occupancy", json={"household_id": hid, "room_id": room_id, "occupied": False}, headers=host_headers)
    assert occ.status_code == 200 and occ.json()["occupancy_status"] == "unoccupied"
    spike = client.post("/simulation/power-spike", json={"household_id": hid, "room_id": room_id, "watts": 1200, "duration_seconds": 30}, headers=host_headers)
    assert spike.status_code == 200 and spike.json()["watts"] == 1200
