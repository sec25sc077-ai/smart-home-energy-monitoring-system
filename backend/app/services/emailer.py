"""Delivery of one-time codes.

Uses Brevo HTTP API when configured (BREVO_API_KEY / BREVO_SENDER_EMAIL).
With no API key the code is written to the server log instead, so local
development works without a mail provider; the API only echoes the code back
when the environment is not production, never from a production deployment.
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

    if not settings.brevo_configured:
        logger.warning(
            "Brevo not configured - %s code for %s is %s (development only)",
            purpose,
            to,
            code,
        )
        return "logged"

    payload = {
        "sender": {
            "name": settings.brevo_sender_name,
            "email": settings.brevo_sender_email,
        },
        "to": [{"email": to}],
        "subject": subject,
        "textContent": body,
    }

    try:
        with httpx.Client(timeout=20) as client:
            response = client.post(
                "https://api.brevo.com/v3/smtp/email",
                json=payload,
                headers={
                    "api-key": settings.brevo_api_key,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
            )
            response.raise_for_status()
        return "email"
    except Exception:  # noqa: BLE001 - delivery failure must not leak details
        logger.exception("Brevo delivery to %s failed", to)
        return "failed"
