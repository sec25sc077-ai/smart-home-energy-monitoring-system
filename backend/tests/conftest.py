"""Pytest fixtures: isolated SQLite test database, seeded demo household and helpers."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

TEST_DB = BACKEND_DIR / "data" / "test_suite.db"
for suffix in ("", "-wal", "-shm"):
    target = Path(str(TEST_DB) + suffix)
    if target.exists():
        target.unlink()

os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB.as_posix()}"
os.environ["SECRET_KEY"] = "test-suite-secret-key-not-for-production"
os.environ["ENVIRONMENT"] = "development"
os.environ["AUTO_START_SIMULATION"] = "false"
os.environ["SEED_DEMO_DATA"] = "true"
os.environ["SIM_TICK_SECONDS"] = "2"
os.environ["HOST_EMAIL"] = "host.owner@example.com"
os.environ["HOST_PASSWORD"] = "HostOwner#2026"
os.environ["HOST_NAME"] = "Test Owner"
os.environ["IOT_API_KEY"] = ""
for provider_var in (
    "RESEND_API_KEY",
    "SENDGRID_API_KEY",
    "BREVO_API_KEY",
    "SMTP2GO_API_KEY",
    "MAILJET_API_KEY",
    "MAILJET_API_SECRET",
    "SMTP_HOST",
    "EMAIL_PROVIDER",
):
    os.environ[provider_var] = ""

from fastapi.testclient import TestClient  # noqa: E402

from app.core.rate_limit import reset_rate_limits  # noqa: E402
from app.database.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Household, OTPVerification, Resident, Wearable  # noqa: E402

HOST_EMAIL = "host.owner@example.com"
HOST_PASSWORD = "HostOwner#2026"
PASSWORD = "Resident#Pass2026"


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def _clear_rate_limits():
    reset_rate_limits()
    yield
    reset_rate_limits()


@pytest.fixture(scope="session")
def host_headers(client):
    # Bypass any OTP resend cooldown left by earlier tests so the shared host session can be created.
    from datetime import timedelta

    db = SessionLocal()
    try:
        for row in db.query(OTPVerification).filter(OTPVerification.purpose == "host_login").all():
            row.created_at = row.created_at - timedelta(seconds=300)
        db.commit()
    finally:
        db.close()
    r = client.post("/auth/host/login", json={"email": HOST_EMAIL, "password": HOST_PASSWORD})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["dev_code"], "dev code expected in development email mode"
    v = client.post("/auth/host/verify-otp", json={"challenge": body["challenge"], "code": body["dev_code"]})
    assert v.status_code == 200, v.text
    token = v.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def register_user(client, *, email: str, household: str, full_name: str = "Test Resident", mobile: str = "9876500001"):
    return client.post(
        "/auth/register",
        json={
            "full_name": full_name,
            "email": email,
            "mobile": mobile,
            "password": PASSWORD,
            "confirm_password": PASSWORD,
            "household_name": household,
            "address": "12 Test Street, Bengaluru",
            "agree_terms": True,
        },
    )


def verify_user(client, email: str, code: str):
    return client.post("/auth/verify-otp", json={"email": email, "code": code})


def login_user(client, email: str, password: str = PASSWORD, client_instance=None):
    target = client_instance or client
    return target.post("/auth/login", json={"email": email, "password": password})


def onboard_resident(client, *, email: str, household: str, full_name: str = "Test Resident", mobile: str = "9876500001"):
    """Register, verify with the dev code, log in and return (token, user dict, register body)."""
    r = register_user(client, email=email, household=household, full_name=full_name, mobile=mobile)
    assert r.status_code == 201, r.text
    reg = r.json()
    v = verify_user(client, email, reg["dev_code"])
    assert v.status_code == 200, v.text
    login = login_user(client, email)
    assert login.status_code == 200, login.text
    body = login.json()
    return body["access_token"], body["user"], body


def resident_context(email: str):
    db = SessionLocal()
    try:
        from app.models import User

        user = db.query(User).filter(User.email == email).first()
        household = db.get(Household, user.household_id)
        resident = db.query(Resident).filter(Resident.user_id == user.id).first()
        wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first()
        return {"household_id": household.id, "resident_id": resident.id, "wearable_id": wearable.wearable_id, "user_id": user.id}
    finally:
        db.close()
