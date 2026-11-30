"""One-time codes (email OTP) and TOTP second factors.

Codes are never stored in plaintext: the six-digit value is hashed with
HMAC-SHA256 keyed by SECRET_KEY, so a database leak does not reveal live codes.
TOTP follows RFC 6238 (SHA-1, 30s step, 6 digits) so standard authenticator
apps work without extra dependencies.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

from app.config import settings

OTP_DIGITS = 6
TOTP_STEP = 30
TOTP_DIGITS = 6


def generate_code() -> str:
    """Cryptographically random numeric code, zero-padded."""
    return "".join(str(secrets.randbelow(10)) for _ in range(OTP_DIGITS))


def hash_code(code: str) -> str:
    return hmac.new(
        settings.secret_key.encode(), code.strip().encode(), hashlib.sha256
    ).hexdigest()


def verify_code(code: str, stored_hash: str) -> bool:
    return hmac.compare_digest(hash_code(code), stored_hash)


# --------------------------------------------------------------------------- #
# TOTP
# --------------------------------------------------------------------------- #
def new_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def totp_at(secret: str, timestamp: float | None = None) -> tuple[str, int]:
    """Return (code, step) for a timestamp (defaults to now)."""
    counter = int((timestamp if timestamp is not None else time.time()) // TOTP_STEP)
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    binary = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(binary % (10**TOTP_DIGITS)).zfill(TOTP_DIGITS), counter


def match_totp(secret: str, code: str, window: int = 1) -> int | None:
    """Verify a code within +/- `window` steps; returns the matched step."""
    candidate = (code or "").strip().replace(" ", "")
    if not candidate.isdigit() or len(candidate) != TOTP_DIGITS:
        return None
    now = time.time()
    for drift in range(-window, window + 1):
        expected, step = totp_at(secret, now + drift * TOTP_STEP)
        if hmac.compare_digest(expected, candidate):
            return step
    return None


def otpauth_uri(secret: str, account: str) -> str:
    issuer = quote(settings.mfa_issuer)
    label = quote(f"{settings.mfa_issuer}:{account}")
    return (
        f"otpauth://totp/{label}?secret={secret}&issuer={issuer}"
        f"&algorithm=SHA1&digits={TOTP_DIGITS}&period={TOTP_STEP}"
    )
