"""Delivery of one-time codes.

Uses SMTP when configured (SMTP_HOST / SMTP_FROM). With no SMTP settings the
code is written to the server log instead, so local development works without
a mail provider; the API only echoes the code back when the environment is not
production, never from a production deployment.
"""
from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage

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

    if not settings.smtp_configured:
        logger.warning(
            "SMTP not configured - %s code for %s is %s (development only)",
            purpose,
            to,
            code,
        )
        return "logged"

    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = settings.smtp_from
    message["To"] = to
    message.set_content(body)

    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as client:
            if settings.smtp_starttls:
                client.starttls()
            if settings.smtp_user:
                client.login(settings.smtp_user, settings.smtp_password)
            client.send_message(message)
        return "email"
    except Exception:  # noqa: BLE001 - delivery failure must not leak details
        logger.exception("SMTP delivery to %s failed", to)
        return "failed"
