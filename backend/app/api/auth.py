"""Authentication API: registration, email OTP, resident login, host login,
refresh sessions, logout and password reset."""
from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from app.config import settings
from app.core.otp import consume_otp, issue_otp, seconds_until_resend
from app.core.rate_limit import check_rate_limit
from app.core.security import (
    audit,
    client_ip,
    create_access_token,
    create_refresh_session,
    decode_token,
    get_current_user,
    hash_password,
    hash_refresh_token,
    user_role_name,
    verify_password,
)
from app.database.db import get_db
from app.models import Household, OTPVerification, Resident, Role, User, UserSession, Wearable, utcnow
from app.schemas.schemas import (
    ForgotPasswordRequest,
    HostOTPVerifyRequest,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    ResendOTPRequest,
    ResetPasswordRequest,
    VerifyOTPRequest,
)
from app.services.emailer import send_otp_email

logger = logging.getLogger("smarthome.auth")
router = APIRouter(prefix="/auth", tags=["auth"])


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    name, domain = email.split("@", 1)
    visible = name[:2] if len(name) > 2 else name[:1]
    return f"{visible}{'*' * max(len(name) - len(visible), 1)}@{domain}"


def _cookie_kwargs() -> dict[str, Any]:
    return {
        "key": settings.cookie_name,
        "httponly": True,
        "secure": settings.cookie_secure,
        "samesite": settings.cookie_samesite,
        "path": "/auth",
        "max_age": settings.refresh_token_days * 86400,
    }


def _set_refresh_cookie(response: Response, raw_refresh: str) -> None:
    response.set_cookie(value=raw_refresh, **_cookie_kwargs())


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(key=settings.cookie_name, path="/auth", secure=settings.cookie_secure, httponly=True, samesite=settings.cookie_samesite)


def _user_out(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "full_name": user.full_name,
        "mobile": user.mobile,
        "role": user_role_name(user),
        "household_id": user.household_id,
        "email_verified": user.email_verified_at is not None,
        "is_active": user.is_active,
        "notify_email": user.notify_email,
        "notify_in_app": user.notify_in_app,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
    }


def _issue_session(db: Session, user: User, request: Request, response: Response) -> dict[str, Any]:
    access = create_access_token(user)
    refresh = create_refresh_session(db, user, request)
    _set_refresh_cookie(response, refresh)
    user.last_login_at = utcnow()
    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()
    return {
        "access_token": access,
        "token_type": "bearer",
        "expires_in": settings.access_token_minutes * 60,
        # Also returned for non-browser clients and as a fallback when a browser blocks cross-site cookies.
        "refresh_token": refresh,
        "refresh_expires_in": settings.refresh_token_days * 86400,
        "user": _user_out(user),
    }


def _deliver_otp(db: Session, user: User, record: OTPVerification, code: str, purpose: str) -> tuple[str, str | None]:
    """Send the OTP and record the real delivery result."""
    status, error = send_otp_email(user.email, code, purpose, user.full_name.split(" ")[0] if user.full_name else "")
    record.delivery_status = status
    record.delivery_error = (error or "")[:255] or None
    db.commit()
    return status, error


def _dev_code(code: str) -> str | None:
    """Development-only email testing mode. Never returned in production or when email is configured."""
    return code if settings.expose_development_codes else None


def _otp_response(message: str, email: str, record: OTPVerification, code: str, status: str, error: str | None) -> dict[str, Any]:
    if status == "failed":
        message = (
            "Your account exists, but we could not send the verification code email. "
            "Use Resend code to try again. Your account is not verified yet."
        )
    elif status == "dev_logged":
        message = "Development mode: no email provider is configured, so the verification code was written to the server log."
    return {
        "message": message,
        "email": email,
        "email_masked": _mask_email(email),
        "delivery": status,
        "delivery_error": error if status == "failed" else None,
        "expires_in": settings.otp_ttl_minutes * 60,
        "resend_after": settings.otp_resend_seconds,
        "dev_code": _dev_code(code) if status != "failed" else None,
        "otp_required": True,
    }


def _lockout_minutes(user: User) -> int:
    return settings.login_lock_minutes


def _register_failed_attempt(db: Session, user: User, max_attempts: int, reason: str, ip: str) -> None:
    user.failed_login_attempts = int(user.failed_login_attempts or 0) + 1
    if user.failed_login_attempts >= max_attempts:
        user.locked_until = utcnow() + timedelta(minutes=_lockout_minutes(user))
        user.failed_login_attempts = 0
        audit(db, user.email, "account_locked", "user", user.id, f"{max_attempts} failed attempts ({reason})", ip=ip)
    else:
        db.commit()
    audit(db, user.email, "login_failed", "user", user.id, reason, ip=ip)


def _is_locked(user: User) -> bool:
    return user.locked_until is not None and user.locked_until > utcnow()


# --------------------------------------------------------------------------- #
# Registration + email verification
# --------------------------------------------------------------------------- #
@router.post("/register", status_code=201)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    check_rate_limit(f"register:{ip}", 8, 3600)
    if not settings.allow_registration:
        raise HTTPException(status_code=403, detail="Self-registration is currently disabled.")
    email = str(payload.email).lower().strip()
    if db.query(User).filter(User.email == email).first() is not None:
        raise HTTPException(status_code=409, detail="An account with this email address already exists. Sign in or reset your password.")
    household_name = payload.household_name.strip()
    if db.query(Household).filter(Household.name.ilike(household_name)).first() is not None:
        raise HTTPException(status_code=409, detail="A household with this name already exists. Use a different household name or ask the host to add you to an existing household.")

    from app.services.provisioning import register_resident_account

    try:
        user, household, _resident = register_resident_account(
            db,
            full_name=payload.full_name,
            email=email,
            mobile=payload.mobile,
            password_hash=hash_password(payload.password),
            household_name=household_name,
            address=payload.address,
        )
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        logger.exception("Registration failed")
        raise HTTPException(status_code=503, detail="Could not create your account right now. Please try again.") from exc

    # Give the new household a realistic starting history (labelled DEMO DATA) so
    # charts and forecasts work immediately when simulation mode is enabled.
    if settings.seed_demo_data:
        try:
            from app.ml.forecast import forecast_household
            from app.services import recommendations
            from app.services.seed import seed_household_history

            seed_household_history(db, household, days=30, is_demo=True)
            household.simulation_status = "running" if settings.auto_start_simulation else "stopped"
            db.commit()
            forecast_household(db, household)
            recommendations.generate_recommendations(db, household.id, is_demo=True)
        except Exception:  # noqa: BLE001 - never block registration on demo seeding
            logger.exception("Initial household seeding failed for household %s", household.id)
            db.rollback()

    audit(db, email, "register", "user", user.id, f"household={household.id}", user=user, ip=ip)

    record, code = issue_otp(db, user, "register", ip)
    status, error = _deliver_otp(db, user, record, code, "register")
    audit(db, email, "otp_sent", "user", user.id, f"purpose=register delivery={status}", user=user, ip=ip)
    return _otp_response("Your verification code has been sent to your registered email address.", email, record, code, status, error)


@router.post("/verify-otp")
def verify_otp(payload: VerifyOTPRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    email = str(payload.email).lower().strip()
    check_rate_limit(f"verify:{ip}:{email}", 15, 600)
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        raise HTTPException(status_code=400, detail="Incorrect verification code.")
    if user.email_verified_at is not None:
        return {"message": "This email address is already verified. You can sign in.", "verified": True, "already_verified": True}
    try:
        consume_otp(db, user, "register", payload.code)
    except HTTPException as exc:
        audit(db, email, "otp_failed", "user", user.id, f"purpose=register {exc.detail}", user=user, ip=ip)
        raise
    user.email_verified_at = utcnow()
    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()
    audit(db, email, "email_verified", "user", user.id, user=user, ip=ip)
    return {"message": "Email verified successfully. You can now sign in with your email and password.", "verified": True}


@router.post("/resend-otp")
def resend_otp(payload: ResendOTPRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    check_rate_limit(f"resend:{ip}", 10, 900)
    email = str(payload.email).lower().strip()
    purpose = (payload.purpose or "register").strip().lower()
    if purpose not in ("register", "password_reset"):
        raise HTTPException(status_code=422, detail="Unsupported OTP purpose.")
    user = db.query(User).filter(User.email == email).first()
    generic = "If an account exists for that email, a new verification code has been sent."
    if user is None or not user.is_active:
        return {"message": generic, "delivery": "sent", "resend_after": settings.otp_resend_seconds, "otp_required": True}
    if purpose == "register" and user.email_verified_at is not None:
        return {"message": "This email address is already verified. You can sign in.", "already_verified": True, "otp_required": False}
    try:
        record, code = issue_otp(db, user, purpose, ip)
    except HTTPException as exc:
        raise exc
    status, error = _deliver_otp(db, user, record, code, purpose)
    audit(db, email, "otp_resent", "user", user.id, f"purpose={purpose} delivery={status}", user=user, ip=ip)
    body = _otp_response("A new verification code has been sent to your registered email address. The previous code is no longer valid.", email, record, code, status, error)
    body.pop("already_verified", None)
    return body


# --------------------------------------------------------------------------- #
# Resident login
# --------------------------------------------------------------------------- #
@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    email = str(payload.email).lower().strip()
    check_rate_limit(f"login:{ip}:{email}", 12, 300)
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        # Constant-ish response to avoid account enumeration.
        audit(db, email, "login_failed", "user", detail="unknown email", ip=ip)
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if _is_locked(user):
        wait = max(int((user.locked_until - utcnow()).total_seconds() // 60), 1)
        audit(db, email, "login_blocked_locked", "user", user.id, ip=ip)
        raise HTTPException(status_code=423, detail=f"Account temporarily locked after repeated failed attempts. Try again in about {wait} minute(s) or reset your password.")

    role = user_role_name(user)
    if not verify_password(payload.password, user.password_hash):
        _register_failed_attempt(db, user, settings.login_max_attempts, "bad password", ip)
        remaining = max(settings.login_max_attempts - int(user.failed_login_attempts or 0), 0)
        detail = "Invalid email or password."
        if remaining <= 2:
            detail = f"Invalid email or password. {remaining} attempt(s) left before the account is locked."
        raise HTTPException(status_code=401, detail=detail)

    if role == "host":
        audit(db, email, "login_wrong_portal", "user", user.id, "host tried resident portal", user=user, ip=ip)
        raise HTTPException(status_code=403, detail="This is a host account. Use the Host Login page.")
    if not user.is_active:
        audit(db, email, "login_blocked_inactive", "user", user.id, ip=ip)
        raise HTTPException(status_code=403, detail="This account has been deactivated. Contact the host.")
    if user.email_verified_at is None:
        audit(db, email, "login_blocked_unverified", "user", user.id, ip=ip)
        raise HTTPException(status_code=403, detail="Email not verified. Enter the verification code sent to your email address.")
    if user.household_id is None:
        audit(db, email, "login_blocked_no_household", "user", user.id, ip=ip)
        raise HTTPException(status_code=403, detail="No household is linked to this account yet. Contact the host.")

    session = _issue_session(db, user, request, response)
    audit(db, email, "login_success", "user", user.id, "portal=resident", user=user, ip=ip)
    return session


# --------------------------------------------------------------------------- #
# Host login (password + email OTP). Separate page, no public registration.
# --------------------------------------------------------------------------- #
def _host_account(db: Session, email: str) -> User | None:
    user = db.query(User).filter(User.email == email).first()
    if user is None or user_role_name(user) != "host":
        return None
    if settings.host_email and user.email != settings.host_email:
        return None
    return user


@router.post("/host/login")
def host_login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    email = str(payload.email).lower().strip()
    check_rate_limit(f"hostlogin:{ip}:{email}", 8, 600)
    user = _host_account(db, email)
    if user is None:
        audit(db, email, "host_login_failed", "user", detail="not a host account", ip=ip)
        raise HTTPException(status_code=401, detail="Invalid host credentials.")
    if _is_locked(user):
        wait = max(int((user.locked_until - utcnow()).total_seconds() // 60), 1)
        raise HTTPException(status_code=423, detail=f"Host account temporarily locked. Try again in about {wait} minute(s).")
    if not verify_password(payload.password, user.password_hash):
        _register_failed_attempt(db, user, settings.host_login_max_attempts, "host bad password", ip)
        raise HTTPException(status_code=401, detail="Invalid host credentials.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Host account is disabled.")

    try:
        record, code = issue_otp(db, user, "host_login", ip)
    except HTTPException as exc:
        if exc.status_code == 429:
            # OTP was sent recently; tell the host to use it or wait.
            wait = seconds_until_resend(db, email, "host_login")
            challenge = create_access_token(user, scope="host_otp", ttl_seconds=settings.otp_ttl_minutes * 60 + wait)
            raise HTTPException(
                status_code=429,
                detail=f"A host verification code was sent recently. Use that code or request a new one in {wait} seconds.",
                headers={"Retry-After": str(wait), "X-Host-Challenge": challenge},
            )
        raise
    status, error = _deliver_otp(db, user, record, code, "host_login")
    audit(db, email, "host_login_password_ok", "user", user.id, f"otp delivery={status}", user=user, ip=ip)
    challenge = create_access_token(user, scope="host_otp", ttl_seconds=settings.otp_ttl_minutes * 60 + 300)
    body = _otp_response("A host sign-in verification code has been sent to the configured owner email address.", email, record, code, status, error)
    body["challenge"] = challenge
    return body


@router.post("/host/resend-otp")
def host_resend_otp(payload: dict, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    check_rate_limit(f"hostresend:{ip}", 6, 900)
    challenge = str(payload.get("challenge") or "")
    try:
        data = decode_token(challenge)
    except HTTPException as exc:
        raise HTTPException(status_code=401, detail="Host sign-in expired. Enter your email and password again.") from exc
    if data.get("scope") != "host_otp":
        raise HTTPException(status_code=401, detail="Invalid host challenge.")
    user = _host_account(db, str(data.get("email", "")).lower())
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid host challenge.")
    record, code = issue_otp(db, user, "host_login", ip)
    status, error = _deliver_otp(db, user, record, code, "host_login")
    audit(db, user.email, "host_otp_resent", "user", user.id, f"delivery={status}", user=user, ip=ip)
    return _otp_response("A new host verification code has been sent. The previous code is no longer valid.", user.email, record, code, status, error)


@router.post("/host/verify-otp")
def host_verify_otp(payload: HostOTPVerifyRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    check_rate_limit(f"hostverify:{ip}", 15, 600)
    try:
        data = decode_token(payload.challenge)
    except HTTPException as exc:
        raise HTTPException(status_code=401, detail="Host sign-in expired. Enter your email and password again.") from exc
    if data.get("scope") != "host_otp":
        raise HTTPException(status_code=401, detail="Invalid host challenge.")
    user = _host_account(db, str(data.get("email", "")).lower())
    if user is None or not user.is_active:
        raise HTTPException(status_code=403, detail="Host access denied.")
    try:
        consume_otp(db, user, "host_login", payload.code)
    except HTTPException as exc:
        audit(db, user.email, "host_otp_failed", "user", user.id, str(exc.detail), user=user, ip=ip)
        raise
    session = _issue_session(db, user, request, response)
    audit(db, user.email, "host_login_success", "user", user.id, user=user, ip=ip)
    return session


# --------------------------------------------------------------------------- #
# Refresh, logout, current user
# --------------------------------------------------------------------------- #
@router.post("/refresh")
def refresh_session(request: Request, response: Response, payload: RefreshRequest | None = None, db: Session = Depends(get_db)):
    # An explicit token in the body wins (non-browser clients); otherwise use the HttpOnly cookie.
    raw = (payload.refresh_token if payload and payload.refresh_token else None) or request.cookies.get(settings.cookie_name)
    if not raw:
        raise HTTPException(status_code=401, detail="No refresh session. Please sign in.")
    token_hash = hash_refresh_token(raw)
    session = db.query(UserSession).filter(UserSession.refresh_token_hash == token_hash).first()
    if session is None or session.revoked_at is not None or session.expires_at < utcnow():
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    user = db.get(User, session.user_id)
    if user is None or not user.is_active or user.email_verified_at is None:
        session.revoked_at = utcnow()
        db.commit()
        _clear_refresh_cookie(response)
        raise HTTPException(status_code=401, detail="Account is not available.")
    if user_role_name(user) == "host" and settings.host_email and user.email != settings.host_email:
        session.revoked_at = utcnow()
        db.commit()
        raise HTTPException(status_code=403, detail="Host access denied.")

    # Rotate: revoke the old session and issue a fresh one.
    new_raw = create_refresh_session(db, user, request)
    session.revoked_at = utcnow()
    db.commit()
    _set_refresh_cookie(response, new_raw)
    return {
        "access_token": create_access_token(user),
        "token_type": "bearer",
        "expires_in": settings.access_token_minutes * 60,
        "refresh_token": new_raw,
        "refresh_expires_in": settings.refresh_token_days * 86400,
        "user": _user_out(user),
    }


@router.post("/logout")
def logout(request: Request, response: Response, payload: RefreshRequest | None = None, db: Session = Depends(get_db)):
    raw = (payload.refresh_token if payload and payload.refresh_token else None) or request.cookies.get(settings.cookie_name)
    if raw:
        session = db.query(UserSession).filter(UserSession.refresh_token_hash == hash_refresh_token(raw)).first()
        if session is not None and session.revoked_at is None:
            session.revoked_at = utcnow()
            db.commit()
            user = db.get(User, session.user_id)
            audit(db, user.email if user else None, "logout", "user", session.user_id, ip=client_ip(request), user=user)
    _clear_refresh_cookie(response)
    return {"message": "Signed out successfully."}


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    data = _user_out(user)
    data["household"] = None
    if user.household_id is not None:
        household = db.get(Household, user.household_id)
        if household is not None:
            data["household"] = {"id": household.id, "name": household.name, "is_demo": household.is_demo, "simulation_status": household.simulation_status}
    data["resident"] = None
    if user_role_name(user) == "resident":
        resident = db.query(Resident).filter(Resident.user_id == user.id).first()
        if resident is not None:
            wearable = db.query(Wearable).filter(Wearable.resident_id == resident.id).first()
            data["resident"] = {"id": resident.id, "full_name": resident.full_name, "wearable_id": wearable.wearable_id if wearable else None}
    return data


# --------------------------------------------------------------------------- #
# Password reset
# --------------------------------------------------------------------------- #
@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    email = str(payload.email).lower().strip()
    check_rate_limit(f"forgot:{ip}", 8, 900)
    user = db.query(User).filter(User.email == email).first()
    generic = "If an account exists for that email, a password reset code has been sent."
    if user is None or not user.is_active:
        return {"message": generic, "otp_required": True, "resend_after": settings.otp_resend_seconds}
    try:
        record, code = issue_otp(db, user, "password_reset", ip)
    except HTTPException as exc:
        if exc.status_code == 429:
            raise
        raise
    status, error = _deliver_otp(db, user, record, code, "password_reset")
    audit(db, email, "password_reset_requested", "user", user.id, f"delivery={status}", user=user, ip=ip)
    body = {
        "message": generic if status != "failed" else "We could not send the reset email right now. Please try again shortly.",
        "otp_required": True,
        "delivery": status,
        "expires_in": settings.otp_ttl_minutes * 60,
        "resend_after": settings.otp_resend_seconds,
        "dev_code": _dev_code(code),
        "email_masked": _mask_email(email),
    }
    return body


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    email = str(payload.email).lower().strip()
    check_rate_limit(f"reset:{ip}:{email}", 10, 900)
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        raise HTTPException(status_code=400, detail="Incorrect verification code.")
    try:
        consume_otp(db, user, "password_reset", payload.code)
    except HTTPException as exc:
        audit(db, email, "password_reset_failed", "user", user.id, str(exc.detail), user=user, ip=ip)
        raise
    user.password_hash = hash_password(payload.new_password)
    user.failed_login_attempts = 0
    user.locked_until = None
    if user.email_verified_at is None:
        user.email_verified_at = utcnow()
    # Revoke every existing session after a password reset.
    for session in db.query(UserSession).filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)).all():
        session.revoked_at = utcnow()
    db.commit()
    audit(db, email, "password_reset_success", "user", user.id, "all sessions revoked", user=user, ip=ip)
    return {"message": "Password reset successfully. You can now sign in with your new password.", "reset": True}
