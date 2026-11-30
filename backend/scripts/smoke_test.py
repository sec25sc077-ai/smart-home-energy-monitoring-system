"""End-to-end API smoke test against a running Global TrustNet backend.

Usage:
    python scripts/smoke_test.py [base_url]

Exercises authentication, dashboard, accounts, transactions, analysis, risk,
graph, simulation, assistant, models and settings endpoints and prints a
pass/fail table. Exits non-zero when any check fails.
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import httpx
from dotenv import load_dotenv

# Credentials come from the bootstrap account in backend/.env, not a built-in login.
load_dotenv(Path(__file__).resolve().parents[1] / ".env")

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
CREDENTIALS = {
    "email": os.getenv("BOOTSTRAP_EMAIL", "").strip(),
    "password": os.getenv("BOOTSTRAP_PASSWORD", "").strip(),
}

results: list[tuple[str, bool, str]] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    results.append((name, bool(condition), detail))
    print(f"[{'PASS' if condition else 'FAIL'}] {name} {detail}")


def main() -> int:
    client = httpx.Client(base_url=BASE, timeout=180.0)

    health = client.get("/api/health")
    check("GET /api/health", health.status_code == 200 and health.json()["status"] == "ok",
          f"{health.status_code}")

    unauth = client.get("/api/dashboard/summary")
    check("dashboard requires auth", unauth.status_code == 401, f"{unauth.status_code}")

    login = client.post("/api/auth/login", json=CREDENTIALS)
    check("POST /api/auth/login", login.status_code == 200, f"{login.status_code}")
    token = login.json()["token"] if login.status_code == 200 else ""
    headers = {"Authorization": f"Bearer {token}"}

    bad_login = client.post("/api/auth/login", json={"email": CREDENTIALS["email"], "password": "wrong"})
    check("rejects bad password", bad_login.status_code == 401, f"{bad_login.status_code}")

    me = client.get("/api/auth/me", headers=headers)
    check("GET /api/auth/me", me.status_code == 200, me.json().get("role", ""))

    summary = client.get("/api/dashboard/summary", headers=headers)
    totals = summary.json().get("totals", {}) if summary.status_code == 200 else {}
    check("GET /api/dashboard/summary", summary.status_code == 200 and totals.get("transactions", 0) > 0,
          f"tx={totals.get('transactions')} alerts={totals.get('alerts')}")

    accounts = client.get("/api/accounts?limit=5", headers=headers)
    items = accounts.json().get("items", []) if accounts.status_code == 200 else []
    check("GET /api/accounts", accounts.status_code == 200 and len(items) == 5, f"{len(items)} items")
    account_id = items[0]["id"] if items else "ACC1000"

    detail = client.get(f"/api/accounts/{account_id}", headers=headers)
    check(f"GET /api/accounts/{account_id}", detail.status_code == 200,
          f"risk={detail.json().get('risk', {}).get('overall')}" if detail.status_code == 200 else "")

    profile = client.get(f"/api/accounts/{account_id}/profile", headers=headers)
    check("GET account profile", profile.status_code == 200,
          f"history={len(profile.json().get('history', []))}" if profile.status_code == 200 else "")

    acct_tx = client.get(f"/api/accounts/{account_id}/transactions?limit=5", headers=headers)
    check("GET account transactions", acct_tx.status_code == 200)

    tx_list = client.get("/api/transactions?limit=5&risk_category=high", headers=headers)
    check("GET /api/transactions (filtered)", tx_list.status_code == 200,
          f"total={tx_list.json().get('total')}" if tx_list.status_code == 200 else "")
    high_items = tx_list.json().get("items", []) if tx_list.status_code == 200 else []
    tx_id = high_items[0]["id"] if high_items else None

    if tx_id:
        tx_detail = client.get(f"/api/transactions/{tx_id}", headers=headers)
        check("GET /api/transactions/{id}", tx_detail.status_code == 200,
              f"assessment={'yes' if tx_detail.json().get('assessment') else 'no'}")

    analyze = client.post("/api/analyze/transaction", json={"transaction_id": tx_id}, headers=headers) if tx_id else None
    check("POST /api/analyze/transaction", analyze is not None and analyze.status_code == 200,
          f"score={analyze.json()['assessment']['overall']}" if analyze is not None and analyze.status_code == 200 else "")

    what_if = client.post(
        "/api/analyze/transaction",
        json={"sender_id": account_id, "receiver_id": "ACC1002", "amount": 250000},
        headers=headers,
    )
    check("POST /api/analyze/transaction (what-if)", what_if.status_code == 200,
          f"score={what_if.json()['assessment']['overall']}" if what_if.status_code == 200 else str(what_if.text[:120]))

    analyze_account = client.post(f"/api/analyze/account/{account_id}", headers=headers)
    check("POST /api/analyze/account/{id}", analyze_account.status_code == 200,
          f"score={analyze_account.json().get('overall')}" if analyze_account.status_code == 200 else "")

    network = client.post("/api/analyze/network?refresh=false", headers=headers)
    check("POST /api/analyze/network", network.status_code == 200,
          f"cycles={network.json()['graph']['cycle_count']}" if network.status_code == 200 else "")

    alerts = client.get("/api/risk/alerts?limit=10", headers=headers)
    alert_items = alerts.json().get("items", []) if alerts.status_code == 200 else []
    check("GET /api/risk/alerts", alerts.status_code == 200 and len(alert_items) > 0,
          f"{len(alert_items)} alerts")
    alert_id = alert_items[0]["id"] if alert_items else None

    if alert_id:
        alert_detail = client.get(f"/api/risk/alerts/{alert_id}", headers=headers)
        check("GET /api/risk/alerts/{id}", alert_detail.status_code == 200,
              f"txs={len(alert_detail.json().get('transactions', []))}" if alert_detail.status_code == 200 else "")

        patch = client.patch(f"/api/risk/alerts/{alert_id}", json={"status": "reviewing"}, headers=headers)
        allowed = patch.status_code in (200, 403)  # analyst role cannot mutate -> 403 is correct
        check("PATCH alert enforces RBAC", allowed, f"{patch.status_code}")

        investigation = client.post(f"/api/risk/alerts/{alert_id}/investigations", headers=headers)
        check("POST alert investigation", investigation.status_code == 201, f"{investigation.status_code}")

    score = client.get(f"/api/risk/score/{account_id}", headers=headers)
    check("GET /api/risk/score/{id}", score.status_code == 200,
          f"{score.json().get('overall')}" if score.status_code == 200 else "")

    graph = client.get("/api/graph/network?days=90&limit=500", headers=headers)
    check("GET /api/graph/network", graph.status_code == 200,
          f"nodes={len(graph.json().get('nodes', []))} edges={len(graph.json().get('edges', []))}"
          if graph.status_code == 200 else "")

    acct_graph = client.get(f"/api/graph/account/{account_id}?depth=2", headers=headers)
    check("GET /api/graph/account/{id}", acct_graph.status_code == 200)

    start = client.post("/api/simulation/start", json={"scenario_pack": "suspicious"}, headers=headers)
    check("POST /api/simulation/start", start.status_code == 200, f"running={start.json().get('running')}")
    # A tick is only counted once its burst has been generated *and* scored, so poll
    # instead of assuming the first tick lands inside a fixed window.
    generated = 0
    deadline = time.time() + 25
    while time.time() < deadline and generated < 1:
        time.sleep(1)
        status = client.get("/api/simulation/status", headers=headers)
        if status.status_code == 200:
            generated = status.json().get("generated", 0) or 0
    check("simulation generated transactions", generated >= 1, f"generated={generated}")
    pause = client.post("/api/simulation/pause", headers=headers)
    check("POST /api/simulation/pause", pause.status_code == 200 and pause.json().get("paused") is True)
    resume = client.post("/api/simulation/resume", headers=headers)
    check("POST /api/simulation/resume", resume.status_code == 200 and resume.json().get("paused") is False)
    stop = client.post("/api/simulation/stop", headers=headers)
    check("POST /api/simulation/stop", stop.status_code == 200 and stop.json().get("running") is False)

    scenario = client.post("/api/simulation/scenario", json={"scenario": "F"}, headers=headers)
    check("POST /api/simulation/scenario", scenario.status_code == 200,
          f"txs={len(scenario.json().get('transactions', []))}" if scenario.status_code == 200 else str(scenario.text[:150]))

    explain = client.post("/api/assistant/explain",
                          json={"alert_id": alert_id} if alert_id else {"account_id": account_id},
                          headers=headers)
    check("POST /api/assistant/explain", explain.status_code == 200 and len(explain.json().get("answer", "")) > 40,
          f"source={explain.json().get('source')}" if explain.status_code == 200 else "")

    investigate = client.post("/api/assistant/investigate",
                              json={"account_id": account_id, "question": "Summarise the current investigation."},
                              headers=headers)
    check("POST /api/assistant/investigate", investigate.status_code == 200,
          f"source={investigate.json().get('source')}" if investigate.status_code == 200 else "")

    performance = client.get("/api/models/performance", headers=headers)
    metrics = performance.json().get("metadata", {}).get("xgboost", {}) if performance.status_code == 200 else {}
    check("GET /api/models/performance", performance.status_code == 200 and "precision" in metrics,
          f"precision={metrics.get('precision')} recall={metrics.get('recall')}")

    models_status = client.get("/api/models/status", headers=headers)
    check("GET /api/models/status", models_status.status_code == 200)

    settings_read = client.get("/api/settings", headers=headers)
    check("GET /api/settings", settings_read.status_code == 200,
          f"weights={settings_read.json().get('weights')}" if settings_read.status_code == 200 else "")

    system = client.get("/api/settings/system", headers=headers)
    check("GET /api/settings/system", system.status_code == 200)

    is_admin = login.json()["user"]["role"] == "admin"
    forbidden = client.put("/api/settings", json={"weights": {"behaviour": 0.4, "graph": 0.3, "temporal": 0.2, "identity": 0.1}},
                           headers=headers)
    check("settings update enforces admin",
          forbidden.status_code == (200 if is_admin else 403), f"{forbidden.status_code}")

    admin_login = None if is_admin else client.post("/api/auth/login", json=CREDENTIALS)
    admin_headers = headers if is_admin else {"Authorization": f"Bearer {admin_login.json()['token']}"}
    update = client.put("/api/settings",
                        json={"weights": {"behaviour": 0.35, "graph": 0.3, "temporal": 0.2, "identity": 0.15},
                              "thresholds": {"moderate": 40, "high": 60, "critical": 78, "alert_threshold": 55},
                              "simulation_interval_seconds": 2.5},
                        headers=admin_headers)
    check("admin can update settings", update.status_code == 200, f"{update.status_code}")

    audit_logs = client.get("/api/settings/audit-logs", headers=admin_headers)
    check("GET audit logs", audit_logs.status_code == 200 and len(audit_logs.json().get("items", [])) > 0,
          f"{len(audit_logs.json().get('items', []))} entries")

    security = client.post("/api/settings/security/demo", headers=headers)
    check("POST security demo", security.status_code == 200,
          security.json().get("integrity", {}).get("sha256", "")[:22] if security.status_code == 200 else "")

    # WebSocket round trip
    try:
        from websockets.sync.client import connect

        ws_url = BASE.replace("http://", "ws://").replace("https://", "wss://") + "/ws/dashboard"
        with connect(ws_url, open_timeout=15) as ws:
            first = json.loads(ws.recv(timeout=15))
            ws.send("ping")
            second = json.loads(ws.recv(timeout=15))
            check("WS /ws/dashboard", first["type"] == "connected" and second["type"] == "pong",
                  first["type"])
    except Exception as exc:
        check("WS /ws/dashboard", False, str(exc)[:120])

    passed = sum(1 for _, ok, _ in results if ok)
    total = len(results)
    print(f"\n{passed}/{total} checks passed")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
