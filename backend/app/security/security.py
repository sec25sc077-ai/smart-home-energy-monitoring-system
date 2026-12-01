"""Security primitives: password hashing, signed session tokens, RBAC,
transaction integrity hashing and cryptographic demonstrations.

Notes
-----
* Passwords use PBKDF2-HMAC-SHA256 with per-user random salt (stdlib only).
* Session tokens are HMAC-SHA256 signed payloads (JWT-like, no external deps).
* ECDSA and AES-256-GCM demonstrations are labelled as demos of digital
  identity / at-rest encryption, not a substitute for a real KYC or HSM stack.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Any

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import settings
from app.database.db import get_db
from app.models import AuditLog, User

PBKDF2_ITERATIONS = 210_000
TOKEN_TTL_SECONDS = 60 * 60 * 12

ROLE_RANK = {"analyst": 1, "senior_analyst": 2, "admin": 3}

bearer_scheme = HTTPBearer(auto_error=False)


# --------------------------------------------------------------------------- #
# Passwords
# --------------------------------------------------------------------------- #
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt_hex, digest_hex = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt_hex), int(iterations)
        )
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


# --------------------------------------------------------------------------- #
# Session tokens
# --------------------------------------------------------------------------- #
def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _unb64(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def create_token(
    subject: str,
    role: str,
    name: str,
    ttl_seconds: int | None = None,
    scope: str = "session",
    extra: dict[str, Any] | None = None,
) -> str:
    payload = {
        "sub": subject,
        "role": role,
        "name": name,
        "scope": scope,
        "iat": int(time.time()),
        "exp": int(time.time()) + (ttl_seconds or TOKEN_TTL_SECONDS),
        "jti": secrets.token_hex(8),
    }
    if extra:
        payload.update(extra)
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    signature = hmac.new(settings.secret_key.encode(), body.encode(), hashlib.sha256).digest()
    return f"{body}.{_b64(signature)}"


def decode_token(token: str) -> dict[str, Any]:
    try:
        body, signature = token.split(".", 1)
        expected = hmac.new(
            settings.secret_key.encode(), body.encode(), hashlib.sha256
        ).digest()
        if not hmac.compare_digest(_unb64(signature), expected):
            raise ValueError("bad signature")
        payload = json.loads(_unb64(body))
        if payload.get("exp", 0) < time.time():
            raise ValueError("expired")
        return payload
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid session token: {exc}",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


# --------------------------------------------------------------------------- #
# FastAPI dependencies
# --------------------------------------------------------------------------- #
def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials)
    # Short-lived MFA challenge tokens must never authenticate a request.
    if payload.get("scope", "session") != "session":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session token required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = db.query(User).filter(User.email == payload["sub"]).first()
    if user is None:
        raise HTTPException(status_code=401, detail="User no longer exists")
    return user


def require_role(minimum: str):
    """Dependency factory enforcing a minimum role rank."""

    def _checker(user: User = Depends(get_current_user)) -> User:
        if ROLE_RANK.get(user.role, 0) < ROLE_RANK[minimum]:
            raise HTTPException(
                status_code=403,
                detail=f"Requires {minimum.replace('_', ' ')} role",
            )
        return user

    return _checker


def audit(
    db: Session,
    actor: str,
    action: str,
    entity: str = "",
    entity_id: str = "",
    detail: str = "",
) -> None:
    db.add(
        AuditLog(
            actor=actor,
            action=action,
            entity=entity,
            entity_id=str(entity_id),
            detail=detail,
        )
    )
    db.commit()


# --------------------------------------------------------------------------- #
# Integrity + cryptography demos
# --------------------------------------------------------------------------- #
def transaction_hash(payload: dict[str, Any]) -> str:
    """SHA-256 integrity hash over the canonical transaction payload."""
    canonical = json.dumps(payload, sort_keys=True, default=str, separators=(",", ":"))
    return "sha256:" + hashlib.sha256(canonical.encode()).hexdigest()


def verify_transaction_hash(payload: dict[str, Any], stored_hash: str) -> bool:
    return hmac.compare_digest(transaction_hash(payload), stored_hash)


def sign_transaction_ecdsa(payload: dict[str, Any]) -> dict[str, str]:
    """Demonstration of an ECDSA (SECP256R1) digital signature."""
    private_key = ec.generate_private_key(ec.SECP256R1())
    message = json.dumps(payload, sort_keys=True, default=str).encode()
    signature = private_key.sign(message, ec.ECDSA(hashes.SHA256()))
    public_pem = private_key.public_key().public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    return {
        "algorithm": "ECDSA P-256 / SHA-256",
        "signature": "base64:" + base64.b64encode(signature).decode(),
        "public_key_pem": public_pem.decode(),
        "scope": "demonstration of digital identity verification, not a KYC provider",
    }


def encrypt_sensitive(plaintext: str, key: bytes | None = None) -> dict[str, str]:
    """AES-256-GCM demonstration for sensitive data at rest."""
    key = key or hashlib.sha256(settings.secret_key.encode()).digest()
    nonce = secrets.token_bytes(12)
    ciphertext = AESGCM(key).encrypt(nonce, plaintext.encode(), None)
    return {
        "algorithm": "AES-256-GCM",
        "nonce": base64.b64encode(nonce).decode(),
        "ciphertext": base64.b64encode(ciphertext).decode(),
    }


def hash_chain(previous: str, payload: dict[str, Any]) -> str:
    """Simple append-only integrity chain used in audit export demos."""
    material = previous + json.dumps(payload, sort_keys=True, default=str)
    return hashlib.sha256(material.encode()).hexdigest()
