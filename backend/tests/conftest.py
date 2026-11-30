"""Test configuration: isolated SQLite database, fresh seed, cached models."""
from __future__ import annotations

import os
from pathlib import Path

import pytest

TEST_DB = Path(__file__).resolve().parents[1] / "data" / "test_trustnet.db"

# Must be set before app.config is imported anywhere.
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB.as_posix()}"
os.environ["SEED_TRANSACTION_COUNT"] = "1200"
os.environ["SIMULATION_INTERVAL_SECONDS"] = "1"

TEST_EMAIL = "qa.analyst@trustnet.test"
TEST_PASSWORD = "qa-test-password"
os.environ.setdefault("BOOTSTRAP_EMAIL", TEST_EMAIL)
os.environ.setdefault("BOOTSTRAP_PASSWORD", TEST_PASSWORD)
os.environ.setdefault("BOOTSTRAP_ROLE", "analyst")
os.environ.setdefault("ALLOW_REGISTRATION", "true")
os.environ.setdefault("REQUIRE_EMAIL_VERIFICATION", "true")
os.environ.setdefault("OTP_RESEND_SECONDS", "0")


@pytest.fixture(scope="session")
def client():
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(str(TEST_DB) + suffix)
        if candidate.exists():
            candidate.unlink()

    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def auth_headers(client):
    response = client.post(
        "/api/auth/login",
        json={"email": os.environ["BOOTSTRAP_EMAIL"], "password": os.environ["BOOTSTRAP_PASSWORD"]},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}
