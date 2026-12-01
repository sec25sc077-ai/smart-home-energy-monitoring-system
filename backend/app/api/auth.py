from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.config import settings
from app.database.db import get_db
from app.models import OneTimeCode, User
from app.schemas.schemas import (
    AuthMessage,
    ForgotPasswordRequest,
    LoginRequest,
    LoginResponse,
    MfaChallengeRequest,
    MfaDisableRequest,
    MfaEnableRequest,
    MfaSetupRequest,
    MfaSetupResponse,
    RegisterRequest,
    ResendCodeRequest,
    ResetPasswordRequest,
    UserOut,
    VerifyEmailRequest,
)
from app.security.otp import (
    generate_code,
    hash_code,
    match_totp,
    new_totp_secret,
    otpauth_uri,
    verify_code,
)
from app.security.security import (
    TOKEN_TTL_SECONDS,
    audit,
    create_token,
    decode_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.services.emailer import send_code

router = APIRouter(prefix="/api/auth", tags=["auth"])

MFA_CHALLENGE_TTL_SECONDS = 300
# Throttles code requests per (email, purpose) inside this process.
_recent_sends: dict[tuple[str, str], float] = {}


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _user_out(user: User) -> UserOut:
    return UserOut(
        email=user.email,
        name=user.name,
        role=user.role,
        email_verified=user.email_verified_at is not None,
        mfa_enabled=bool(user.mfa_enabled),
    )


def _session(user: User) -> LoginResponse:
    return LoginResponse(
        token=create_token(user.email, user.role, user.name),
        user=_user_out(user),
        expires_in=TOKEN_TTL_SECONDS,
    )


def _throttle(email: str, purpose: str) -> None:
    key = (email, purpose)
    elapsed = time.time() - _recent_sends.get(key, 0.0)
    if elapsed < settings.otp_resend_seconds:
        raise HTTPException(
            status_code=429,
            detail=f"Please wait {int(settings.otp_resend_seconds - elapsed)}s before requesting another code",
        )
    _recent_sends[key] = time.time()


def _issue_code(db: Session, user: User, purpose: str) -> str:
    """Invalidate outstanding codes for this purpose and return the new code."""
    for stale in (
        db.query(OneTimeCode)
        .filter(
            OneTimeCode.user_id == user.id,
            OneTimeCode.purpose == purpose,
            OneTimeCode.consumed_at.is_(None),
        )
        .all()
    ):
        stale.consumed_at = _now()
    code = generate_code()
    db.add(
        OneTimeCode(
            user_id=user.id,
            purpose=purpose,
            code_hash=hash_code(code),
            expires_at=_now() + timedelta(minutes=settings.otp_ttl_minutes),
        )
    )
    db.commit()
    return code


def _consume_code(db: Session, user: User, purpose: str, code: str) -> None:
    record = (
        db.query(OneTimeCode)
        .filter(
            OneTimeCode.user_id == user.id,
            OneTimeCode.purpose == purpose,
            OneTimeCode.consumed_at.is_(None),
        )
        .order_by(OneTimeCode.created_at.desc())
        .first()
    )
    if record is None or record.expires_at < _now():
        raise HTTPException(status_code=400, detail="Code expired. Request a new one.")

    record.attempts += 1
    if record.attempts > settings.otp_max_attempts:
        record.consumed_at = _now()
        db.commit()
        raise HTTPException(status_code=429, detail="Too many attempts. Request a new code.")

    if not verify_code(code, record.code_hash):
        db.commit()
        raise HTTPException(status_code=400, detail="Incorrect code")

    record.consumed_at = _now()
    db.commit()


def _portal_gate(user: User, portal: str | None) -> None:
    """Keep the two front doors apart.

    ``host`` is the operator console and belongs to administrators; ``user`` is
    the investigator workspace for analyst and senior analyst accounts. A caller
    that sends no portal (scripted clients, tests) skips the routing check, so
    authorisation still comes from the account role on every protected route.
    """
    if portal is None:
        return
    if portal == "host" and user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="This account has no host access. Use the user sign-in option.",
        )
    if portal == "user" and user.role == "admin":
        raise HTTPException(
            status_code=403,
            detail="Administrator accounts sign in through the host option.",
        )


def _send(user: User, code: str, purpose: str) -> str:
    return send_code(user.email, code, purpose)


def _dev_code(code: str) -> str | None:
    return code if settings.expose_development_codes else None


@router.post("/register", response_model=AuthMessage, status_code=201)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    if not settings.registration_enabled:
        raise HTTPException(status_code=403, detail="Self-registration is disabled")
    email = payload.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    # Check the throttle before creating anything so a rejected request has no effect.
    if settings.require_email_verification:
        _throttle(email, "email_verify")

    user = User(
        email=email,
        name=payload.name.strip(),
        role="analyst",
        password_hash=hash_password(payload.password),
        email_verified_at=None if settings.require_email_verification else _now(),
        mfa_enabled=False,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    audit(db, email, "register", "user", str(user.id), "self-service sign-up")

    if not settings.require_email_verification:
        return AuthMessage(message="Account created. You can sign in now.")

    code = _issue_code(db, user, "email_verify")
    delivery = _send(user, code, "email_verify")
    return AuthMessage(
        message="Account created. Enter the verification code sent to your email.",
        delivery=delivery,
        dev_code=_dev_code(code),
    )


@router.post("/verify-email", response_model=LoginResponse)
def verify_email(payload: VerifyEmailRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if user is None:
        raise HTTPException(status_code=400, detail="Incorrect code")

    _consume_code(db, user, "email_verify", payload.code)
    user.email_verified_at = _now()
    db.commit()
    audit(db, user.email, "email_verified", "user", str(user.id))
    return _session(user)


@router.post("/resend-code", response_model=AuthMessage)
def resend_code(payload: ResendCodeRequest, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    _throttle(email, payload.purpose)
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        # Same response either way so accounts cannot be enumerated.
        return AuthMessage(message="If that account exists, a code has been sent.")
    if payload.purpose == "email_verify" and user.email_verified_at is not None:
        return AuthMessage(message="That email address is already verified.")
    code = _issue_code(db, user, payload.purpose)
    delivery = _send(user, code, payload.purpose)
    return AuthMessage(message="If that account exists, a code has been sent.", delivery=delivery, dev_code=_dev_code(code))


@router.post("/forgot-password", response_model=AuthMessage)
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    email = payload.email.lower().strip()
    _throttle(email, "password_reset")
    user = db.query(User).filter(User.email == email).first()
    if user is None:
        return AuthMessage(message="If that account exists, a reset code has been sent.")
    code = _issue_code(db, user, "password_reset")
    delivery = _send(user, code, "password_reset")
    audit(db, email, "password_reset_requested", "user", str(user.id))
    return AuthMessage(
        message="If that account exists, a reset code has been sent.",
        delivery=delivery,
        dev_code=_dev_code(code),
    )


@router.post("/reset-password", response_model=LoginResponse)
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if user is None:
        raise HTTPException(status_code=400, detail="Incorrect code")
    _consume_code(db, user, "password_reset", payload.code)
    user.password_hash = hash_password(payload.new_password)
    if user.email_verified_at is None:
        user.email_verified_at = _now()
    db.commit()
    audit(db, user.email, "password_reset", "user", str(user.id))
    return _session(user)


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower().strip()).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        audit(db, payload.email, "login_failed", entity="user")
        raise HTTPException(status_code=401, detail="Invalid email or password")

    if settings.require_email_verification and user.email_verified_at is None:
        audit(db, user.email, "login_blocked_unverified", "user", str(user.id))
        raise HTTPException(
            status_code=403,
            detail="Email not verified. Enter the code sent to your email address.",
        )

    try:
        _portal_gate(user, payload.portal)
    except HTTPException:
        audit(
            db,
            user.email,
            "login_wrong_portal",
            "user",
            str(user.id),
            f"portal={payload.portal} role={user.role}",
        )
        raise

    if user.mfa_enabled and user.mfa_secret:
        audit(db, user.email, "login_mfa_challenge", "user", str(user.id))
        return LoginResponse(
            user=_user_out(user),
            mfa_required=True,
            challenge=create_token(
                user.email,
                user.role,
                user.name,
                ttl_seconds=MFA_CHALLENGE_TTL_SECONDS,
                scope="mfa",
                extra={"portal": payload.portal},
            ),
        )

    user.last_login_at = _now()
    db.commit()
    audit(db, user.email, "login_success", entity="user", entity_id=str(user.id))
    return _session(user)


@router.post("/mfa/verify", response_model=LoginResponse)
def verify_mfa(payload: MfaChallengeRequest, db: Session = Depends(get_db)):
    data = decode_token(payload.challenge)
    if data.get("scope") != "mfa":
        raise HTTPException(status_code=401, detail="Invalid challenge")
    user = db.query(User).filter(User.email == data["sub"]).first()
    if user is None or not user.mfa_enabled or not user.mfa_secret:
        raise HTTPException(status_code=401, detail="Invalid challenge")

    # The portal chosen at the password step travels inside the signed challenge.
    try:
        _portal_gate(user, data.get("portal"))
    except HTTPException:
        audit(db, user.email, "login_wrong_portal", "user", str(user.id), "mfa step")
        raise

    step = match_totp(user.mfa_secret, payload.code)
    if step is None:
        audit(db, user.email, "mfa_failed", "user", str(user.id))
        raise HTTPException(status_code=401, detail="Incorrect verification code")
    if user.mfa_last_step is not None and step <= user.mfa_last_step:
        raise HTTPException(status_code=401, detail="That code was already used")

    user.mfa_last_step = step
    user.last_login_at = _now()
    db.commit()
    audit(db, user.email, "login_mfa_success", "user", str(user.id))
    return _session(user)


@router.post("/mfa/setup", response_model=MfaSetupResponse)
def setup_mfa(
    payload: MfaSetupRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Password incorrect")
    secret = new_totp_secret()
    user.mfa_secret = secret
    user.mfa_enabled = False
    user.mfa_last_step = None
    db.commit()
    audit(db, user.email, "mfa_setup_started", "user", str(user.id))
    return MfaSetupResponse(secret=secret, otpauth_uri=otpauth_uri(secret, user.email), mfa_enabled=False)


@router.post("/mfa/enable", response_model=MfaSetupResponse)
def enable_mfa(
    payload: MfaEnableRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not user.mfa_secret:
        raise HTTPException(status_code=400, detail="Start MFA setup first")
    step = match_totp(user.mfa_secret, payload.code)
    if step is None:
        raise HTTPException(status_code=400, detail="Incorrect verification code")
    user.mfa_enabled = True
    user.mfa_last_step = step
    db.commit()
    audit(db, user.email, "mfa_enabled", "user", str(user.id))
    return MfaSetupResponse(
        secret=user.mfa_secret,
        otpauth_uri=otpauth_uri(user.mfa_secret, user.email),
        mfa_enabled=True,
    )


@router.post("/mfa/disable", response_model=UserOut)
def disable_mfa(
    payload: MfaDisableRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Password incorrect")
    if not user.mfa_secret or match_totp(user.mfa_secret, payload.code) is None:
        raise HTTPException(status_code=400, detail="Current verification code required")
    user.mfa_enabled = False
    user.mfa_secret = None
    user.mfa_last_step = None
    db.commit()
    audit(db, user.email, "mfa_disabled", "user", str(user.id))
    return _user_out(user)


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return _user_out(user)
