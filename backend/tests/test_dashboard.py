"""Dashboard, attribution, analytics and report tests."""
from __future__ import annotations

from datetime import timedelta

from app.database.db import SessionLocal
from app.models import EnergyAttribution, ESP32Device, Household, Resident, Room, WastageEvent, utcnow
from app.services import analytics
from conftest import onboard_resident, resident_context


def test_dashboard_and_analytics_for_new_resident(client, host_headers):
    email = "dash.resident@example.com"
    token, user, _ = onboard_resident(client, email=email, household="Dashboard Test Home", full_name="Dash Resident")
    headers = {"Authorization": f"Bearer {token}"}

    # Overview: seeded DEMO history powers cards and charts immediately.
    dash = client.get("/resident/dashboard?range=7d", headers=headers)
    assert dash.status_code == 200, dash.text
    data = dash.json()
    assert data["household"]["name"] == "Dashboard Test Home"
    for key in ("current_power_w", "today_kwh", "today_cost", "month_kwh", "energy_saved_kwh", "active_rooms", "connected_devices", "active_warnings", "series", "rooms", "forecast"):
        assert key in data
    assert len(data["series"]) == 7
    assert data["data_contains_demo"] is True
    assert len(data["rooms"]) == 5
    assert data["rooms_total"] == 5
    assert data["forecast"]["daily"]["method"] == "xgboost"
    assert data["forecast"]["daily"]["mae"] is not None
    assert data["forecast"]["monthly"]["predicted_kwh"] > 0
    assert data["me"]["wearable_id"].startswith("BLE-")

    # Date filters
    for range_key in ("today", "30d", "month"):
        r = client.get(f"/resident/dashboard?range={range_key}", headers=headers)
        assert r.status_code == 200, r.text
    custom = client.get(f"/resident/dashboard?range=custom&date_from={(utcnow() - timedelta(days=5)).date().isoformat()}&date_to={utcnow().date().isoformat()}", headers=headers)
    assert custom.status_code == 200 and len(custom.json()["series"]) == 6
    assert client.get("/resident/dashboard?range=custom&date_from=bad&date_to=bad", headers=headers).status_code == 422

    # Individual energy monitoring
    energy = client.get("/resident/energy?range=30d", headers=headers)
    assert energy.status_code == 200, energy.text
    ed = energy.json()
    assert ed["resident"]["full_name"] == "Dash Resident"
    assert ed["resident"]["wearable_id"].startswith("BLE-")
    for key in ("period_kwh", "period_cost", "today_kwh", "week_kwh", "month_kwh", "series", "by_room", "individual_kwh", "shared_kwh", "attribution_method"):
        assert key in ed
    assert ed["period_kwh"] > 0
    assert len(ed["series"]) == 30
    # Attribution never exceeds household room consumption.
    assert ed["household_attributed_kwh"] <= ed["household_rooms_kwh"] + 1e-6

    # Rooms & room detail
    rooms = client.get("/rooms", headers=headers)
    assert rooms.status_code == 200
    room_list = rooms.json()["rooms"]
    assert {r["name"] for r in room_list} >= {"Living Room", "Bedroom 1", "Kitchen"}
    for card in room_list:
        for key in ("occupancy_status", "current_power_w", "today_kwh", "month_kwh", "resident_count", "sensors", "device_status", "wastage_status", "threshold_w"):
            assert key in card
        assert card["wastage_status"] in ("normal", "unusual", "wastage", "offline")
    room_id = room_list[0]["id"]
    detail = client.get(f"/rooms/{room_id}?range=7d", headers=headers)
    assert detail.status_code == 200, detail.text
    dd = detail.json()
    assert dd["room"]["id"] == room_id
    assert len(dd["series"]) == 7
    assert len(dd["sensors"]) >= 2
    occ = client.get(f"/rooms/{room_id}/occupancy", headers=headers)
    assert occ.status_code == 200
    assert "occupancy_note" in occ.json()
    assert client.get(f"/rooms/{room_id}/energy?range=7d", headers=headers).status_code == 200

    # Household monitoring: main meter vs sum of rooms with visible difference
    household_energy = client.get("/household/energy?range=30d", headers=headers)
    assert household_energy.status_code == 200, household_energy.text
    he = household_energy.json()
    assert he["main_meter_kwh"] > 0 and he["rooms_total_kwh"] > 0
    assert he["difference_kwh"] > 0  # distribution loss in the seed is shown, not hidden
    assert he["difference_pct"] is not None
    assert he["individual_attributed_kwh"] >= 0 and he["unassigned_kwh"] >= 0
    assert abs((he["attributed_kwh"] + he["unassigned_kwh"]) - he["rooms_total_kwh"]) < 0.05
    assert len(he["room_breakdown"]) == 5

    # Analytics endpoints
    consumption = client.get("/analytics/consumption?range=30d", headers=headers)
    assert consumption.status_code == 200, consumption.text
    c = consumption.json()
    assert c["summary"]["total_kwh"] > 0
    assert len(c["consumption"]["daily"]) == 30
    assert c["consumption"]["weekly"] and c["consumption"]["monthly"]
    assert len(c["room_comparison"]) == 5
    assert c["distribution"] and "attribution_breakdown" in c

    predictions = client.get("/analytics/predictions", headers=headers)
    assert predictions.status_code == 200
    p = predictions.json()
    assert len(p["history"]) == 14
    assert len(p["forecast"]) == 7
    assert p["forecast_daily"]["predicted_kwh"] > 0
    assert "not a guarantee" in p["disclosure"]

    wastage = client.get("/analytics/wastage?range=30d", headers=headers)
    assert wastage.status_code == 200
    assert "events" in wastage.json()

    recs = client.get("/resident/recommendations", headers=headers)
    assert recs.status_code == 200
    rec_data = recs.json()
    assert rec_data["total"] >= 1
    assert "estimate" in rec_data["savings_note"].lower()
    rec_id = rec_data["recommendations"][0]["id"]
    upd = client.patch(f"/resident/recommendations/{rec_id}", headers=headers, json={"status": "applied"})
    assert upd.status_code == 200 and upd.json()["status"] == "applied"

    # CSV and PDF report exports
    csv_resp = client.get("/household/reports?format=csv&range=7d", headers=headers)
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    assert "Rooms kWh" in csv_resp.text and "Summary" in csv_resp.text
    pdf_resp = client.get("/household/reports?format=pdf&range=7d", headers=headers)
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content[:4] == b"%PDF"


def test_individual_shared_and_unassigned_attribution(client, host_headers):
    """BLE presence drives attribution: one resident -> individual, two -> shared, none -> unassigned."""
    email = "attr.resident@example.com"
    token, user, _ = onboard_resident(client, email=email, household="Attribution Test Home", full_name="Attr Owner")
    headers = {"Authorization": f"Bearer {token}"}
    ctx = resident_context(email)
    now = utcnow() - timedelta(minutes=2)

    # Host adds a second resident (with a new wearable) to the same household.
    add = client.post("/host/residents", headers=host_headers, json={"household_id": ctx["household_id"], "full_name": "Second Resident", "mobile": "9876500222"})
    assert add.status_code == 201, add.text
    second_wearable = add.json()["wearable_id"]
    second_resident_id = add.json()["resident_id"]

    rooms = client.get("/rooms", headers=headers).json()["rooms"]
    study = next(r for r in rooms if r["room_type"] == "study")
    room_id = study["id"]
    device_id = study["device_id"]
    assert device_id
    client.post("/iot/device-status", json={"device_id": device_id, "status": "online"}, headers=host_headers)

    def reading(energy_kwh: float, seconds: int):
        r = client.post(
            "/iot/energy-reading",
            json={"device_id": device_id, "room_id": room_id, "ts": (now + timedelta(seconds=seconds)).isoformat(), "power": energy_kwh * 3600000 / 60, "energy_kwh": energy_kwh},
        )
        assert r.status_code == 201, r.text
        return r.json()

    # 1) No BLE presence -> unassigned (even though the room may be occupied by PIR).
    client.post("/iot/occupancy-event", json={"room_id": room_id, "state": "occupied", "ts": now.isoformat()})
    r_none = reading(0.10, 1)
    assert r_none["attribution"]["type"] == "unassigned"

    # 2) Exactly one resident identified -> individual attribution.
    client.post("/iot/ble-event", json={"room_id": room_id, "wearable_id": ctx["wearable_id"], "rssi": -55, "ts": (now + timedelta(seconds=5)).isoformat()})
    r_one = reading(0.20, 10)
    assert r_one["attribution"]["type"] == "individual"
    assert r_one["attribution"]["residents"] == [ctx["resident_id"]]

    # 3) Two residents identified -> equal shared split.
    client.post("/iot/ble-event", json={"room_id": room_id, "wearable_id": second_wearable, "rssi": -62, "ts": (now + timedelta(seconds=15)).isoformat()})
    r_two = reading(0.30, 20)
    assert r_two["attribution"]["type"] == "shared"
    assert sorted(r_two["attribution"]["residents"]) == sorted([ctx["resident_id"], second_resident_id])

    db = SessionLocal()
    try:
        attrs = db.query(EnergyAttribution).filter(EnergyAttribution.reading_id == r_two["reading_id"]).all()
        assert len(attrs) == 2
        assert all(a.attribution_type == "shared" and a.share_ratio == 0.5 and abs(a.energy_kwh - 0.15) < 1e-6 for a in attrs)
        # Reading with no identified resident has no attribution row at all.
        assert db.query(EnergyAttribution).filter(EnergyAttribution.reading_id == r_none["reading_id"]).count() == 0

        # Total attributed across the household never exceeds room consumption.
        household = db.get(Household, ctx["household_id"])
        he = analytics.household_energy(db, household, "today")
        assert he["attributed_kwh"] <= he["rooms_total_kwh"] + 1e-6
        assert he["unassigned_kwh"] >= 0
    finally:
        db.close()

    # The resident's own view shows 0.20 individual + 0.15 shared for these readings.
    mine = client.get("/resident/energy?range=today", headers=headers).json()
    assert mine["resident"]["current_room_name"] == study["name"]
    assert mine["individual_kwh"] >= 0.20 - 1e-6
    assert mine["shared_kwh"] >= 0.15 - 1e-6


def test_host_management_apis_and_audit(client, host_headers):
    # Households
    hhs = client.get("/host/households", headers=host_headers)
    assert hhs.status_code == 200
    assert hhs.json()["count"] >= 1

    create = client.post("/host/households", headers=host_headers, json={"name": "Host Managed Home", "address": "44 Managed Road", "owner_name": "Managed Owner"})
    assert create.status_code == 201, create.text
    hid = create.json()["household"]["id"]
    assert create.json()["household"]["rooms"] == 5

    # Duplicate household name rejected.
    assert client.post("/host/households", headers=host_headers, json={"name": "Host Managed Home", "address": "1 Duplicate Road"}).status_code == 409

    # Rooms: add + update
    add_room = client.post("/host/rooms", headers=host_headers, json={"household_id": hid, "name": "Guest Room", "room_type": "bedroom"})
    assert add_room.status_code == 201, add_room.text
    room_id = add_room.json()["room_id"]
    dup_room = client.post("/host/rooms", headers=host_headers, json={"household_id": hid, "name": "Guest Room", "room_type": "bedroom"})
    assert dup_room.status_code == 409
    patch_room = client.patch(f"/host/rooms/{room_id}", headers=host_headers, json={"name": "Guest Bedroom"})
    assert patch_room.status_code == 200 and patch_room.json()["room"]["name"] == "Guest Bedroom"

    # Devices: register + update + sensors
    dev = client.post("/host/devices", headers=host_headers, json={"household_id": hid, "device_id": "ESP32-CUSTOM-01", "name": "Custom Node", "device_type": "room_node", "room_id": room_id})
    assert dev.status_code == 201, dev.text
    device_pk = dev.json()["device"]["id"]
    assert dev.json()["device"]["device_id"] == "ESP32-CUSTOM-01"
    dup_dev = client.post("/host/devices", headers=host_headers, json={"household_id": hid, "device_id": "ESP32-CUSTOM-01", "name": "Dup", "device_type": "room_node", "room_id": room_id})
    assert dup_dev.status_code == 409
    upd_dev = client.patch(f"/host/devices/{device_pk}", headers=host_headers, json={"name": "Custom Node Renamed", "config": {"report_interval_seconds": 15}})
    assert upd_dev.status_code == 200 and upd_dev.json()["device"]["name"] == "Custom Node Renamed"
    assert upd_dev.json()["device"]["config"]["report_interval_seconds"] == 15
    sensors = client.get(f"/host/sensors?household_id={hid}", headers=host_headers)
    assert sensors.status_code == 200 and sensors.json()["count"] >= 20  # 5 default rooms * 3 + new room * 3 + main

    # Residents: add + edit + assign household/wearable
    res = client.post("/host/residents", headers=host_headers, json={"household_id": hid, "full_name": "Managed Person"})
    assert res.status_code == 201
    rid = res.json()["resident_id"]
    edit_res = client.patch(f"/host/residents/{rid}", headers=host_headers, json={"full_name": "Managed Person Edited", "wearable_id": "BLE-MANAGED-01"})
    assert edit_res.status_code == 200
    residents = client.get(f"/host/residents?household_id={hid}", headers=host_headers).json()["residents"]
    managed = next(r for r in residents if r["id"] == rid)
    assert managed["wearable_id"] == "BLE-MANAGED-01"
    assert managed["full_name"] == "Managed Person Edited"

    # User management: suspend a resident account, then reactivate and unlock.
    email = "hostapi.user@example.com"
    _token, user, _ = onboard_resident(client, email=email, household="Host API User Home")
    users = client.get("/host/users", headers=host_headers).json()["users"]
    row = next(u for u in users if u["email"] == email)
    suspend = client.patch(f"/host/users/{row['id']}", headers=host_headers, json={"is_active": False, "unlock": True})
    assert suspend.status_code == 200
    assert client.post("/auth/login", json={"email": email, "password": "Resident#Pass2026"}).status_code == 403
    reactivate = client.patch(f"/host/users/{row['id']}", headers=host_headers, json={"is_active": True})
    assert reactivate.status_code == 200
    assert client.post("/auth/login", json={"email": email, "password": "Resident#Pass2026"}).status_code == 200

    # Dashboard, analytics, energy, wastage, alerts, settings, audit, security, reports
    dash = client.get("/host/dashboard", headers=host_headers)
    assert dash.status_code == 200, dash.text
    assert dash.json()["totals"]["households"] >= 2
    assert dash.json()["system"]["email_configured"] is False

    assert client.get("/host/energy", headers=host_headers).status_code == 200
    assert client.get("/host/analytics", headers=host_headers).status_code == 200
    assert client.get("/host/settings", headers=host_headers).status_code == 200

    settings_patch = client.patch("/host/settings", headers=host_headers, json={"default_tariff_rate": 8.25, "sim_tick_seconds": 3})
    assert settings_patch.status_code == 200 and settings_patch.json()["settings"]["default_tariff_rate"] == 8.25
    # Restore defaults for other tests.
    client.patch("/host/settings", headers=host_headers, json={"default_tariff_rate": 7.5, "sim_tick_seconds": 2})

    audit = client.get("/host/audit-logs", headers=host_headers)
    assert audit.status_code == 200
    actions = {log["action"] for log in audit.json()["logs"]}
    assert "household_created" in actions and "device_registered" in actions and "user_updated" in actions

    security = client.get("/host/security", headers=host_headers)
    assert security.status_code == 200
    assert "active_sessions" in security.json()

    csv_report = client.get("/host/reports?format=csv&household_id=" + str(hid), headers=host_headers)
    assert csv_report.status_code == 200 and "Rooms kWh" in csv_report.text
    pdf_report = client.get("/host/reports?format=pdf", headers=host_headers)
    assert pdf_report.status_code == 200 and pdf_report.content[:4] == b"%PDF"
    assert client.get("/host/reports?format=xml", headers=host_headers).status_code == 422

    # Contact form (public) -> host inbox
    contact = client.post("/public/contact", json={"name": "Visitor", "email": "visitor@example.com", "subject": "Hello", "message": "I would like to know more about this project."})
    assert contact.status_code == 201
    inbox = client.get("/host/contact-messages", headers=host_headers)
    assert inbox.status_code == 200 and inbox.json()["count"] >= 1
