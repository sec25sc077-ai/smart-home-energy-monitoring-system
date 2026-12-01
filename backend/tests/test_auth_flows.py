"""Registration, OTP verification, password reset and TOTP second factor."""
from __future__ import annotations

import time

from app.security.otp import totp_at

PASSWORD = "correct-horse-battery"


def _register(client, email: str, name: str = "Flow Test") -> str:
    response = client.post(
        "/api/auth/register",
        json={"email": email, "name": name, "password": PASSWORD},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["delivery"] in {"logged", "email"}
    code = body.get("dev_code")
    assert code and len(code) == 6
    return code


def _promote_to_admin(email: str) -> None:
    from app.database.db import SessionLocal
    from app.models import User

    with SessionLocal() as session:
        user = session.query(User).filter(User.email == email).first()
        assert user is not None
        user.role = "admin"
        session.commit()


def test_sign_in_portal_separates_host_and_user(client):
    """The host door is administrator-only; the user door rejects administrators."""
    analyst = "portal.analyst@trustnet.test"
    code = _register(client, analyst, "Portal Analyst")
    assert client.post(
        "/api/auth/verify-email", json={"email": analyst, "code": code}
    ).status_code == 200

    as_user = client.post(
        "/api/auth/login",
        json={"email": analyst, "password": PASSWORD, "portal": "user"},
    )
    assert as_user.status_code == 200, as_user.text

    as_host = client.post(
        "/api/auth/login",
        json={"email": analyst, "password": PASSWORD, "portal": "host"},
    )
    assert as_host.status_code == 403
    assert "host access" in as_host.json()["detail"]

    _promote_to_admin(analyst)

    admin_host = client.post(
        "/api/auth/login",
        json={"email": analyst, "password": PASSWORD, "portal": "host"},
    )
    assert admin_host.status_code == 200, admin_host.text

    admin_user = client.post(
        "/api/auth/login",
        json={"email": analyst, "password": PASSWORD, "portal": "user"},
    )
    assert admin_user.status_code == 403
    assert "host option" in admin_user.json()["detail"]

    # A portal is not a free-text field.
    assert client.post(
        "/api/auth/login",
        json={"email": analyst, "password": PASSWORD, "portal": "root"},
    ).status_code == 422


def test_email_verification_required_before_login(client):
    email = "verify.flow@trustnet.test"
    code = _register(client, email)

    blocked = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert blocked.status_code == 403
    assert "not verified" in blocked.json()["detail"]

    wrong = client.post("/api/auth/verify-email", json={"email": email, "code": "000000"})
    assert wrong.status_code == 400

    ok = client.post("/api/auth/verify-email", json={"email": email, "code": code})
    assert ok.status_code == 200, ok.text
    assert ok.json()["token"]
    assert ok.json()["user"]["email_verified"] is True

    # A code is single use.
    replay = client.post("/api/auth/verify-email", json={"email": email, "code": code})
    assert replay.status_code == 400

    login = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert login.status_code == 200


def test_forgot_password_resets_with_email_code(client):
    email = "reset.flow@trustnet.test"
    code = _register(client, email)
    assert client.post(
        "/api/auth/verify-email", json={"email": email, "code": code}
    ).status_code == 200

    forgot = client.post("/api/auth/forgot-password", json={"email": email})
    assert forgot.status_code == 200
    reset_code = forgot.json()["dev_code"]
    assert reset_code

    new_password = "another-long-passphrase"
    reset = client.post(
        "/api/auth/reset-password",
        json={"email": email, "code": reset_code, "new_password": new_password},
    )
    assert reset.status_code == 200, reset.text

    assert client.post(
        "/api/auth/login", json={"email": email, "password": PASSWORD}
    ).status_code == 401
    assert client.post(
        "/api/auth/login", json={"email": email, "password": new_password}
    ).status_code == 200


def test_unknown_account_reset_does_not_reveal_existence(client):
    response = client.post("/api/auth/forgot-password", json={"email": "nobody@trustnet.test"})
    assert response.status_code == 200
    assert response.json()["dev_code"] is None


def test_totp_second_factor_enrolment_and_login(client):
    email = "mfa.flow@trustnet.test"
    code = _register(client, email, "MFA Flow")
    verified = client.post("/api/auth/verify-email", json={"email": email, "code": code})
    headers = {"Authorization": f"Bearer {verified.json()['token']}"}

    setup = client.post("/api/auth/mfa/setup", json={"password": PASSWORD}, headers=headers)
    assert setup.status_code == 200, setup.text
    secret = setup.json()["secret"]
    assert setup.json()["otpauth_uri"].startswith("otpauth://totp/")

    wrong = client.post("/api/auth/mfa/enable", json={"code": "000000"}, headers=headers)
    assert wrong.status_code == 400

    enrol_code, _ = totp_at(secret)
    enabled = client.post("/api/auth/mfa/enable", json={"code": enrol_code}, headers=headers)
    assert enabled.status_code == 200
    assert enabled.json()["mfa_enabled"] is True

    # Password alone no longer issues a session.
    login = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert login.status_code == 200
    body = login.json()
    assert body["mfa_required"] is True and body["token"] is None and body["challenge"]

    # The enrolment step cannot be replayed.
    replay = client.post(
        "/api/auth/mfa/verify",
        json={"challenge": body["challenge"], "code": enrol_code},
    )
    assert replay.status_code == 401

    next_code, _ = totp_at(secret, time.time() + 30)
    solved = client.post(
        "/api/auth/mfa/verify",
        json={"challenge": body["challenge"], "code": next_code},
    )
    assert solved.status_code == 200, solved.text
    assert solved.json()["token"]
    assert solved.json()["user"]["mfa_enabled"] is True

    # A challenge token cannot be used as a session token.
    bearer = {"Authorization": f"Bearer {body['challenge']}"}
    assert client.get("/api/auth/me", headers=bearer).status_code == 401

    later, _ = totp_at(secret, time.time() + 30)
    disabled = client.post(
        "/api/auth/mfa/disable",
        json={"password": PASSWORD, "code": later},
        headers={"Authorization": f"Bearer {solved.json()['token']}"},
    )
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["mfa_enabled"] is False
