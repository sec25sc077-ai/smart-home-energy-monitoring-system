"""Security primitives: Argon2id password hashing, signed access tokens,
rotating refresh sessions, role checks and audit logging."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import timedelta
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import settings
from app.database.db import get_db
from app.models import AuditLog, Role, User, UserSession, utcnow

_hasher = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=2, hash_len=32, salt_len=16)
bearer_scheme = HTTPBearer(auto_error=False)


# --------------------------------------------------------------------------- #
# Passwords (Argon2id)
# --------------------------------------------------------------------------- #
def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, stored: str) -> bool:
    try:
        return _hasher.verify(stored, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


# --------------------------------------------------------------------------- #
# Access tokens (HMAC-SHA256 signed, stateless, short lived)
# --------------------------------------------------------------------------- #
def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _unb64(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def create_access_token(user: User, scope: str = "session", ttl_seconds: int | None = None, **extra: Any) -> str:
    now = int(time.time())
    payload: dict[str, Any] = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role.name if user.role else "resident",
        "scope": scope,
        "iat": now,
        "exp": now + (ttl_seconds or settings.access_token_minutes * 60),
        "jti": secrets.token_hex(8),
    }
    payload.update(extra)
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    signature = hmac.new(settings.secret_key.encode(), body.encode(), hashlib.sha256).digest()
    return f"{body}.{_b64(signature)}"


def decode_token(token: str) -> dict[str, Any]:
    try:
        body, signature = token.split(".", 1)
        expected = hmac.new(settings.secret_key.encode(), body.encode(), hashlib.sha256).digest()
        if not hmac.compare_digest(_unb64(signature), expected):
            raise ValueError("bad signature")
        payload = json.loads(_unb64(body))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("expired")
        return payload
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired or invalid. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


# --------------------------------------------------------------------------- #
# Refresh sessions (opaque random tokens, stored only as SHA-256 hashes)
# --------------------------------------------------------------------------- #
def hash_refresh_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def create_refresh_session(db: Session, user: User, request: Request | None = None) -> str:
    raw = new_refresh_token()
    ua = (request.headers.get("user-agent", "") if request else "")[:250]
    ip = client_ip(request) if request else ""
    db.add(
        UserSession(
            user_id=user.id,
            refresh_token_hash=hash_refresh_token(raw),
            user_agent=ua,
            ip=ip,
            expires_at=utcnow() + timedelta(days=settings.refresh_token_days),
        )
    )
    db.commit()
    return raw


def client_ip(request: Request | None) -> str:
    if request is None:
        return ""
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (request.client.host if request.client else "")[:64]


# --------------------------------------------------------------------------- #
# FastAPI dependencies
# --------------------------------------------------------------------------- #
def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=401,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials)
    if payload.get("scope") != "session":
        raise HTTPException(status_code=401, detail="A full session token is required")
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="Account is not available")
    if user.email_verified_at is None:
        raise HTTPException(status_code=403, detail="Email address is not verified")
    return user


def require_host(user: User = Depends(get_current_user)) -> User:
    """Host-only gate. Enforced on every host API on the server."""
    if not user.role or user.role.name != "host":
        raise HTTPException(status_code=403, detail="Host access is required for this resource")
    if settings.host_email and user.email.lower() != settings.host_email:
        raise HTTPException(status_code=403, detail="This account is not the configured host")
    return user


def require_resident(user: User = Depends(get_current_user)) -> User:
    if not user.role or user.role.name != "resident" or user.household_id is None:
        raise HTTPException(status_code=403, detail="Resident access is required for this resource")
    return user


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def role_id_for(db: Session, name: str) -> int:
    role = db.query(Role).filter(Role.name == name).first()
    if role is None:
        role = Role(name=name, description={"host": "Project owner", "resident": "Household member"}.get(name, name))
        db.add(role)
        db.flush()
    return role.id


def audit(
    db: Session,
    actor: str | None,
    action: str,
    entity: str = "",
    entity_id: str | int = "",
    detail: str = "",
    *,
    user: User | None = None,
    ip: str = "",
) -> None:
    """Write an audit record. Failures never break the caller's request."""
    try:
        db.add(
            AuditLog(
                actor_email=(actor or (user.email if user else "system") or "system")[:255],
                actor_user_id=user.id if user else None,
                actor_role=(user.role.name if user and user.role else ""),
                action=action[:80],
                entity=entity[:48],
                entity_id=str(entity_id)[:64],
                detail=(detail or "")[:2000],
                ip=(ip or "")[:64],
            )
        )
        db.commit()
    except Exception:  # noqa: BLE001 - auditing must not crash the request
        db.rollback()


def user_role_name(user: User) -> str:
    return user.role.name if user.role else "resident"
