"""Integration tests for the Global TrustNet API."""
from __future__ import annotations

import os

BOOTSTRAP = {
    "email": os.environ["BOOTSTRAP_EMAIL"],
    "password": os.environ["BOOTSTRAP_PASSWORD"],
}


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["models"]["isolation_forest"] is True
    assert body["models"]["xgboost"] is True


def test_login_and_rbac(client):
    denied = client.get("/api/dashboard/summary")
    assert denied.status_code == 401

    bad = client.post(
        "/api/auth/login",
        json={**BOOTSTRAP, "password": "nope"},
    )
    assert bad.status_code == 401

    ok = client.post("/api/auth/login", json=BOOTSTRAP)
    assert ok.status_code == 200
    assert ok.json()["user"]["role"] == "analyst"

    headers = {"Authorization": f"Bearer {ok.json()['token']}"}
    settings_update = client.put(
        "/api/settings",
        json={"weights": {"behaviour": 0.4, "graph": 0.3, "temporal": 0.2, "identity": 0.1}},
        headers=headers,
    )
    assert settings_update.status_code == 403


def test_dashboard_and_dataset(client, auth_headers):
    response = client.get("/api/dashboard/summary", headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    assert body["totals"]["accounts"] > 0
    assert body["totals"]["transactions"] > 0
    assert body["totals"]["alerts"] > 0
    assert set(body["risk_distribution"]) == {"low", "moderate", "high", "critical"}


def test_accounts_and_profiles(client, auth_headers):
    listing = client.get("/api/accounts?limit=3", headers=auth_headers)
    assert listing.status_code == 200
    items = listing.json()["items"]
    assert len(items) == 3
    account_id = items[0]["id"]

    detail = client.get(f"/api/accounts/{account_id}", headers=auth_headers)
    assert detail.status_code == 200
    assert detail.json()["account"]["id"] == account_id
    assert 0 <= detail.json()["risk"]["overall"] <= 100

    profile = client.get(f"/api/accounts/{account_id}/profile", headers=auth_headers)
    assert profile.status_code == 200
    assert "history" in profile.json()

    transactions = client.get(f"/api/accounts/{account_id}/transactions", headers=auth_headers)
    assert transactions.status_code == 200

    missing = client.get("/api/accounts/ACC999999", headers=auth_headers)
    assert missing.status_code == 404


def test_transaction_filters_and_detail(client, auth_headers):
    listing = client.get(
        "/api/transactions?limit=5&risk_category=high&min_amount=100", headers=auth_headers
    )
    assert listing.status_code == 200
    items = listing.json()["items"]
    assert all(item["risk_category"] == "high" for item in items)
    if items:
        detail = client.get(f"/api/transactions/{items[0]['id']}", headers=auth_headers)
        assert detail.status_code == 200
        assert detail.json()["transaction"]["id"] == items[0]["id"]


def test_analysis_endpoints(client, auth_headers):
    accounts = client.get("/api/accounts?limit=2", headers=auth_headers).json()["items"]
    sender, receiver = accounts[0]["id"], accounts[1]["id"]

    account_analysis = client.post(f"/api/analyze/account/{sender}", headers=auth_headers)
    assert account_analysis.status_code == 200
    assessment = account_analysis.json()
    assert 0 <= assessment["overall"] <= 100
    assert len(assessment["reasons"]) >= 0

    what_if = client.post(
        "/api/analyze/transaction",
        json={"sender_id": sender, "receiver_id": receiver, "amount": 50000},
        headers=auth_headers,
    )
    assert what_if.status_code == 200
    body = what_if.json()
    assert body["what_if"] is True
    assert body["assessment"]["model_outputs"]["xgboost_probability"] is not None

    network = client.post("/api/analyze/network?refresh=false", headers=auth_headers)
    assert network.status_code == 200
    assert "graph" in network.json()


def test_alerts_evidence_and_rbac(client, auth_headers):
    listing = client.get("/api/risk/alerts?limit=5", headers=auth_headers)
    assert listing.status_code == 200
    alerts = listing.json()["items"]
    assert alerts

    alert_id = alerts[0]["id"]
    detail = client.get(f"/api/risk/alerts/{alert_id}", headers=auth_headers)
    assert detail.status_code == 200
    payload = detail.json()
    assert payload["alert"]["id"] == alert_id
    assert payload["network_graph"]["nodes"]

    forbidden = client.patch(f"/api/risk/alerts/{alert_id}", json={"status": "closed"}, headers=auth_headers)
    assert forbidden.status_code == 403

    score = client.get(f"/api/risk/score/{alerts[0]['account_id']}", headers=auth_headers)
    assert score.status_code == 200


def test_graph_endpoints(client, auth_headers):
    network = client.get("/api/graph/network?days=90&limit=200", headers=auth_headers)
    assert network.status_code == 200
    body = network.json()
    assert len(body["nodes"]) > 0
    assert len(body["edges"]) > 0

    node_ids = {node["id"] for node in body["nodes"]}
    assert all(edge["source"] in node_ids and edge["target"] in node_ids for edge in body["edges"])

    account = client.get(f"/api/graph/account/{body['nodes'][0]['id']}?depth=2", headers=auth_headers)
    assert account.status_code == 200
    assert "paths" in account.json()


def test_simulation_scenario_and_assistant(client, auth_headers):
    scenario = client.post("/api/simulation/scenario", json={"scenario": "F"}, headers=auth_headers)
    assert scenario.status_code == 200
    generated = scenario.json()["transactions"]
    assert len(generated) >= 3
    assert all(tx["risk_score"] is not None for tx in generated)

    alerts = client.get("/api/risk/alerts?limit=1", headers=auth_headers).json()["items"]
    explain = client.post(
        "/api/assistant/explain", json={"alert_id": alerts[0]["id"]}, headers=auth_headers
    )
    assert explain.status_code == 200
    body = explain.json()
    assert len(body["answer"]) > 40
    assert body["source"] in {"gemini", "local_fallback"}


def test_model_performance_metrics(client, auth_headers):
    response = client.get("/api/models/performance", headers=auth_headers)
    assert response.status_code == 200
    metadata = response.json()["metadata"]
    xgb = metadata["xgboost"]
    assert 0 <= xgb["precision"] <= 1
    assert 0 <= xgb["recall"] <= 1
    assert 0 <= xgb["false_positive_rate"] <= 1
    assert sum(xgb["confusion_matrix"].values()) == metadata["dataset"]["test_rows"]
    assert metadata["isolation_forest"]["calibration"]
    assert metadata["dataset"]["split_strategy"]


def test_websocket_stream(client, auth_headers):
    with client.websocket_connect("/ws/dashboard") as websocket:
        first = websocket.receive_json()
        assert first["type"] == "connected"
        websocket.send_text("ping")
        assert websocket.receive_json()["type"] == "pong"
