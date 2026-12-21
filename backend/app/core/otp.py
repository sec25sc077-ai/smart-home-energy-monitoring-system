"""Email OTP generation, secure hashing, expiry, attempts and rate limits.

Only HMAC-SHA256 hashes of OTP values are stored. Each new code invalidates
earlier codes for the same purpose. Codes expire after OTP_TTL_MINUTES (5 by
default) and are burnt after OTP_MAX_ATTEMPTS (5 by default) wrong guesses.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.config import settings
from app.models import OTPVerification, User, utcnow

PURPOSES = ("register", "host_login", "password_reset", "unlock")


def generate_code() -> str:
    """Cryptographically secure six-digit code (zero padded)."""
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_code(code: str) -> str:
    return hmac.new(settings.secret_key.encode(), code.strip().encode(), hashlib.sha256).hexdigest()


def verify_code(code: str, stored_hash: str) -> bool:
    return hmac.compare_digest(hash_code(code), stored_hash)


def seconds_until_resend(db: Session, email: str, purpose: str) -> int:
    latest = (
        db.query(OTPVerification)
        .filter(OTPVerification.email == email.lower(), OTPVerification.purpose == purpose)
        .order_by(OTPVerification.created_at.desc())
        .first()
    )
    if latest is None:
        return 0
    elapsed = (utcnow() - latest.created_at).total_seconds()
    remaining = int(settings.otp_resend_seconds - elapsed)
    return max(remaining, 0)


def issue_otp(db: Session, user: User, purpose: str, ip: str = "") -> tuple[OTPVerification, str]:
    """Invalidate active codes for this purpose and create a new one atomically."""
    now = utcnow()
    # Lock the user row so two concurrent requests cannot both issue a code.
    locked = db.query(User).filter(User.id == user.id).with_for_update().first()
    if locked is None:
        raise HTTPException(status_code=404, detail="Account not found")

    latest = (
        db.query(OTPVerification)
        .filter(OTPVerification.user_id == user.id, OTPVerification.purpose == purpose)
        .order_by(OTPVerification.created_at.desc())
        .first()
    )
    if latest is not None:
        elapsed = (now - latest.created_at).total_seconds()
        if elapsed < settings.otp_resend_seconds:
            wait = int(settings.otp_resend_seconds - elapsed)
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {wait} seconds before requesting another code.",
                headers={"Retry-After": str(wait)},
            )

    for stale in (
        db.query(OTPVerification)
        .filter(
            OTPVerification.user_id == user.id,
            OTPVerification.purpose == purpose,
            OTPVerification.consumed_at.is_(None),
            OTPVerification.invalidated_at.is_(None),
        )
        .all()
    ):
        stale.invalidated_at = now

    code = generate_code()
    record = OTPVerification(
        user_id=user.id,
        email=user.email.lower(),
        purpose=purpose,
        code_hash=hash_code(code),
        expires_at=now + timedelta(minutes=settings.otp_ttl_minutes),
        attempts=0,
        max_attempts=settings.otp_max_attempts,
        delivery_status="pending",
        request_ip=ip[:64],
        created_at=now,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    return record, code


def consume_otp(db: Session, user: User, purpose: str, code: str) -> None:
    """Verify and consume the latest active OTP. Raises HTTPException on failure."""
    cleaned = (code or "").strip().replace(" ", "").replace("-", "")
    if len(cleaned) != 6 or not cleaned.isdigit():
        raise HTTPException(status_code=400, detail="Enter the six-digit verification code.")

    now = utcnow()
    record = (
        db.query(OTPVerification)
        .filter(OTPVerification.user_id == user.id, OTPVerification.purpose == purpose)
        .order_by(OTPVerification.created_at.desc())
        .with_for_update()
        .first()
    )
    if record is None:
        raise HTTPException(status_code=400, detail="No verification code is active. Request a new code.")

    if record.consumed_at is not None:
        raise HTTPException(status_code=400, detail="This code was already used. Request a new code.")
    if record.invalidated_at is not None:
        raise HTTPException(status_code=400, detail="This code is no longer valid. Use the latest code or request a new one.")
    if record.expires_at < now:
        record.consumed_at = now
        db.commit()
        raise HTTPException(status_code=400, detail="This verification code has expired. Request a new code.")
    if record.attempts >= record.max_attempts:
        record.consumed_at = now
        db.commit()
        raise HTTPException(status_code=429, detail="Too many incorrect attempts. Request a new code.")

    if not verify_code(cleaned, record.code_hash):
        record.attempts += 1
        remaining = max(record.max_attempts - record.attempts, 0)
        if remaining == 0:
            record.consumed_at = now
        db.commit()
        if remaining == 0:
            raise HTTPException(status_code=429, detail="Too many incorrect attempts. Request a new code.")
        raise HTTPException(
            status_code=400,
            detail=f"Incorrect verification code. {remaining} attempt{'s' if remaining != 1 else ''} remaining.",
        )

    record.consumed_at = now
    db.commit()
