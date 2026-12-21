"""Authentication tests: registration, OTP, password reset, lockout, sessions."""
from __future__ import annotations

from datetime import timedelta

from sqlalchemy import func

from app.database.db import SessionLocal
from app.models import OTPVerification, User, utcnow
from app.services import emailer
from conftest import HOST_EMAIL, HOST_PASSWORD, PASSWORD, login_user, onboard_resident, register_user, verify_user


def _otp_record(email: str, purpose: str):
    db = SessionLocal()
    try:
        return (
            db.query(OTPVerification)
            .filter(OTPVerification.email == email, OTPVerification.purpose == purpose)
            .order_by(OTPVerification.created_at.desc())
            .first()
        )
    finally:
        db.close()


def test_registration_validation_messages(client):
    base = {
        "full_name": "Validation User",
        "email": "not-an-email",
        "mobile": "123",
        "password": "weak",
        "confirm_password": "different",
        "household_name": "",
        "address": "x",
        "agree_terms": False,
    }
    r = client.post("/auth/register", json=base)
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], str) and r.json()["detail"]

    # Password policy and mismatch
    r = client.post(
        "/auth/register",
        json={**base, "email": "valid1@example.com", "mobile": "9876500011", "password": "alllowercase1!", "confirm_password": "alllowercase1!", "household_name": "Valid Home", "address": "12 Long Street", "agree_terms": True},
    )
    assert r.status_code == 422
    assert "uppercase" in r.json()["detail"].lower()

    r = client.post(
        "/auth/register",
        json={**base, "email": "valid2@example.com", "mobile": "9876500011", "password": PASSWORD, "confirm_password": PASSWORD + "x", "household_name": "Valid Home", "address": "12 Long Street", "agree_terms": True},
    )
    assert r.status_code == 422
    assert "match" in r.json()["detail"].lower()


def test_register_sends_hashed_otp_and_blocks_unverified_login(client):
    email = "auth.flow1@example.com"
    r = register_user(client, email=email, household="Auth Flow Home 1")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["otp_required"] is True
    assert body["delivery"] == "dev_logged"
    code = body["dev_code"]
    assert code and len(code) == 6 and code.isdigit()
    # Development mode is explicit: the code went to the server log, not an inbox.
    assert "development mode" in body["message"].lower()
    assert "verification code" in body["message"].lower()

    # OTP must never be stored in plaintext.
    record = _otp_record(email, "register")
    assert record is not None
    assert record.code_hash != code
    assert len(record.code_hash) == 64
    assert record.expires_at > utcnow()
    assert record.max_attempts == 5

    # Duplicate email is rejected.
    dup = register_user(client, email=email, household="Another Home Name")
    assert dup.status_code == 409

    # Duplicate household name is rejected.
    dup2 = register_user(client, email="auth.flow1b@example.com", household="Auth Flow Home 1")
    assert dup2.status_code == 409

    # Unverified user cannot sign in.
    blocked = login_user(client, email)
    assert blocked.status_code == 403
    assert "not verified" in blocked.json()["detail"].lower()

    # Wrong OTP fails and counts an attempt.
    wrong = "000000" if code != "000000" else "111111"
    r = client.post("/auth/verify-otp", json={"email": email, "code": wrong})
    assert r.status_code == 400
    assert "incorrect" in r.json()["detail"].lower()
    assert _otp_record(email, "register").attempts == 1

    # Correct OTP verifies.
    ok = verify_user(client, email, code)
    assert ok.status_code == 200, ok.text
    assert ok.json()["verified"] is True

    # Wrong password is rejected.
    assert login_user(client, email, "WrongPass#2026").status_code == 401

    # Correct password signs in, returns access + refresh tokens and sets the HttpOnly refresh cookie.
    login = login_user(client, email)
    assert login.status_code == 200, login.text
    data = login.json()
    assert data["access_token"] and data["refresh_token"]
    assert data["user"]["role"] == "resident"
    cookie_header = login.headers.get("set-cookie", "")
    assert "HttpOnly" in cookie_header
    assert "sh_refresh=" in cookie_header

    me = client.get("/auth/me", headers={"Authorization": f"Bearer {data['access_token']}"})
    assert me.status_code == 200
    assert me.json()["email"] == email
    assert me.json()["household"]["name"] == "Auth Flow Home 1"


def test_otp_resend_invalidates_previous_and_is_throttled(client):
    email = "auth.resend@example.com"
    r = register_user(client, email=email, household="Auth Resend Home")
    assert r.status_code == 201
    first_code = r.json()["dev_code"]

    # Immediate resend is throttled.
    throttled = client.post("/auth/resend-otp", json={"email": email, "purpose": "register"})
    assert throttled.status_code == 429
    assert "wait" in throttled.json()["detail"].lower()

    # Age the OTP record past the cooldown, then resend.
    db = SessionLocal()
    try:
        for row in db.query(OTPVerification).filter(OTPVerification.email == email).all():
            row.created_at = row.created_at - timedelta(seconds=120)
        db.commit()
    finally:
        db.close()

    resent = client.post("/auth/resend-otp", json={"email": email, "purpose": "register"})
    assert resent.status_code == 200, resent.text
    second_code = resent.json()["dev_code"]
    assert second_code

    # The previous code is now invalid; the new one works.
    r_old = verify_user(client, email, first_code)
    assert r_old.status_code == 400
    assert "incorrect" in r_old.json()["detail"].lower() or "no longer valid" in r_old.json()["detail"].lower()
    assert verify_user(client, email, second_code).status_code == 200


def test_otp_expiry_and_attempt_limit(client):
    email = "auth.expiry@example.com"
    r = register_user(client, email=email, household="Auth Expiry Home")
    assert r.status_code == 201
    code = r.json()["dev_code"]

    db = SessionLocal()
    try:
        record = db.query(OTPVerification).filter(OTPVerification.email == email, OTPVerification.purpose == "register").order_by(OTPVerification.id.desc()).first()
        record.expires_at = utcnow() - timedelta(seconds=5)
        db.commit()
    finally:
        db.close()

    expired = verify_user(client, email, code)
    assert expired.status_code == 400
    assert "expired" in expired.json()["detail"].lower()

    # Fresh OTP after cooldown: burn it with five wrong attempts.
    db = SessionLocal()
    try:
        for row in db.query(OTPVerification).filter(OTPVerification.email == email).all():
            row.created_at = row.created_at - timedelta(seconds=120)
        db.commit()
    finally:
        db.close()
    again = client.post("/auth/resend-otp", json={"email": email, "purpose": "register"})
    assert again.status_code == 200
    new_code = again.json()["dev_code"]
    wrong = "000000" if new_code != "000000" else "111111"
    statuses = []
    for _ in range(5):
        statuses.append(client.post("/auth/verify-otp", json={"email": email, "code": wrong}).status_code)
    assert statuses[:4] == [400, 400, 400, 400]
    assert statuses[4] == 429
    # Even the correct code cannot be used now.
    burnt = verify_user(client, email, new_code)
    assert burnt.status_code == 400
    assert "already used" in burnt.json()["detail"].lower()


def test_email_delivery_failure_is_reported_and_does_not_verify_account(client, monkeypatch):
    def fail_send(to, subject, text, html_body=None):
        return "failed", "provider rejected the message (test)"

    monkeypatch.setattr(emailer, "send_email", fail_send)
    email = "auth.mailfail@example.com"
    r = register_user(client, email=email, household="Auth Mail Fail Home")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["delivery"] == "failed"
    assert body["dev_code"] is None
    assert "could not send" in body["message"].lower()

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        assert user.email_verified_at is None
        record = db.query(OTPVerification).filter(OTPVerification.email == email).order_by(OTPVerification.id.desc()).first()
        assert record.delivery_status == "failed"
    finally:
        db.close()

    blocked = login_user(client, email)
    assert blocked.status_code == 403
    monkeypatch.undo()

    # After the provider recovers, resend works and verification succeeds.
    db = SessionLocal()
    try:
        for row in db.query(OTPVerification).filter(OTPVerification.email == email).all():
            row.created_at = row.created_at - timedelta(seconds=120)
        db.commit()
    finally:
        db.close()
    resent = client.post("/auth/resend-otp", json={"email": email, "purpose": "register"})
    assert resent.status_code == 200
    assert resent.json()["delivery"] == "dev_logged"
    assert verify_user(client, email, resent.json()["dev_code"]).status_code == 200
    assert login_user(client, email).status_code == 200


def test_password_reset_flow(client):
    email = "auth.reset@example.com"
    onboard_resident(client, email=email, household="Auth Reset Home")

    # Unknown email gets the same generic response (no account enumeration).
    unknown = client.post("/auth/forgot-password", json={"email": "nobody@example.com"})
    assert unknown.status_code == 200
    assert "if an account exists" in unknown.json()["message"].lower()

    forgot = client.post("/auth/forgot-password", json={"email": email})
    assert forgot.status_code == 200, forgot.text
    code = forgot.json()["dev_code"]
    assert code

    new_password = "NewResident#Pass2026"
    bad = client.post("/auth/reset-password", json={"email": email, "code": "000001" if code != "000001" else "000002", "new_password": new_password, "confirm_password": new_password})
    assert bad.status_code == 400

    weak = client.post("/auth/reset-password", json={"email": email, "code": code, "new_password": "weak", "confirm_password": "weak"})
    assert weak.status_code == 422

    ok = client.post("/auth/reset-password", json={"email": email, "code": code, "new_password": new_password, "confirm_password": new_password})
    assert ok.status_code == 200, ok.text
    assert ok.json()["reset"] is True

    # The code is single-use and the old password no longer works.
    reuse = client.post("/auth/reset-password", json={"email": email, "code": code, "new_password": "Another#Pass2026", "confirm_password": "Another#Pass2026"})
    assert reuse.status_code == 400
    assert login_user(client, email, PASSWORD).status_code == 401
    assert login_user(client, email, new_password).status_code == 200


def test_refresh_rotation_and_logout(client):
    email = "auth.refresh@example.com"
    _token, _user, session_body = onboard_resident(client, email=email, household="Auth Refresh Home")
    refresh_token = session_body["refresh_token"]

    # Refresh via the HttpOnly cookie (TestClient keeps cookies).
    r1 = client.post("/auth/refresh")
    assert r1.status_code == 200, r1.text
    new_access = r1.json()["access_token"]
    assert new_access
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {new_access}"}).status_code == 200

    # The rotated (old) refresh token cannot be reused.
    reuse = client.post("/auth/refresh", json={"refresh_token": refresh_token})
    assert reuse.status_code == 401

    # Logout revokes the current refresh session.
    current_refresh = r1.json()["refresh_token"]
    out = client.post("/auth/logout", json={"refresh_token": current_refresh})
    assert out.status_code == 200
    after = client.post("/auth/refresh", json={"refresh_token": current_refresh})
    assert after.status_code == 401

    # Bearer token from refresh still works until expiry (stateless) but /auth/me without token fails.
    assert client.get("/auth/me").status_code == 401


def test_repeated_wrong_passwords_lock_account(client):
    email = "auth.lock@example.com"
    onboard_resident(client, email=email, household="Auth Lock Home")
    statuses = []
    for _ in range(5):
        statuses.append(login_user(client, email, "BadPass#2026").status_code)
    assert statuses == [401] * 5
    # Even with the correct password the account is now temporarily locked.
    locked = login_user(client, email)
    assert locked.status_code == 423
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        assert user.locked_until is not None and user.locked_until > utcnow()
        assert user.failed_login_attempts == 0
    finally:
        db.close()


def test_host_login_requires_otp_and_rejects_wrong_password(client):
    wrong = client.post("/auth/host/login", json={"email": HOST_EMAIL, "password": "WrongHost#2026"})
    assert wrong.status_code == 401
    assert client.post("/auth/host/login", json={"email": "resident.hosttest@example.com", "password": PASSWORD}).status_code == 401

    ok = client.post("/auth/host/login", json={"email": HOST_EMAIL, "password": HOST_PASSWORD})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["challenge"] and body["dev_code"]
    wrong_otp = "000000" if body["dev_code"] != "000000" else "111111"
    assert client.post("/auth/host/verify-otp", json={"challenge": body["challenge"], "code": wrong_otp}).status_code == 400
    verified = client.post("/auth/host/verify-otp", json={"challenge": body["challenge"], "code": body["dev_code"]})
    assert verified.status_code == 200, verified.text
    assert verified.json()["user"]["role"] == "host"

    # The host OTP challenge token is not a session token.
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {body['challenge']}"}).status_code == 401

    # Host password reset works through the same OTP infrastructure (do not actually reset the shared host).
    forgot = client.post("/auth/forgot-password", json={"email": HOST_EMAIL})
    assert forgot.status_code in (200, 429)
