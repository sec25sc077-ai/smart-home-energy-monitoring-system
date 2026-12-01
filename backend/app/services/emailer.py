"""Delivery of one-time codes.

Uses Resend HTTP API when configured (RESEND_API_KEY). With no API key the
code is written to the server log instead, so local development works without
a mail provider; the API only echoes the code back when the environment is not
production, never from a production deployment.
"""
from __future__ import annotations

import logging

import httpx

from app.config import settings

logger = logging.getLogger("trustnet.email")

SUBJECTS = {
    "email_verify": "Verify your Global TrustNet email address",
    "password_reset": "Reset your Global TrustNet password",
}


def send_code(to: str, code: str, purpose: str) -> str:
    """Send a code and report how it was delivered: email | logged | failed."""
    subject = SUBJECTS.get(purpose, "Your Global TrustNet verification code")
    minutes = settings.otp_ttl_minutes
    body = (
        f"Your {settings.mfa_issuer} verification code is {code}.\n\n"
        f"It expires in {minutes} minutes and can be used once.\n"
        "If you did not request this, ignore this message and consider changing "
        "your password.\n"
    )

    if not settings.resend_configured:
        logger.warning(
            "Resend not configured - %s code for %s is %s (development only)",
            purpose,
            to,
            code,
        )
        return "logged"

    payload = {
        "from": settings.resend_from,
        "to": [to],
        "subject": subject,
        "text": body,
    }

    try:
        with httpx.Client(timeout=20) as client:
            response = client.post(
                "https://api.resend.com/emails",
                json=payload,
                headers={
                    "Authorization": f"Bearer {settings.resend_api_key}",
                    "Content-Type": "application/json",
                },
            )
            response.raise_for_status()
        return "email"
    except Exception:  # noqa: BLE001 - delivery failure must not leak details
        logger.exception("Resend delivery to %s failed", to)
        return "failed"
