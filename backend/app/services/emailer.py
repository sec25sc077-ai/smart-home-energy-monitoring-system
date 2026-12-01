"""Delivery of one-time codes over an HTTP email API.

Managed hosts such as Render block outbound SMTP ports on free instances, so every
supported provider is a plain HTTPS API. The active provider is chosen by
``settings.email_provider``: SMTP2GO, Mailjet, SendGrid or Brevo, whichever has a
complete credential (EMAIL_PROVIDER forces one).

With no credential the code is written to the server log instead, so local
development works without a mail provider; the API only echoes the code back when
the environment is not production, never from a production deployment.
"""
from __future__ import annotations

import logging
from typing import Callable

import httpx

from app.config import settings

logger = logging.getLogger("trustnet.email")

SUBJECTS = {
    "email_verify": "Verify your Global TrustNet email address",
    "password_reset": "Reset your Global TrustNet password",
}

Result = tuple[bool, str]


def _brevo(client: httpx.Client, to: str, subject: str, body: str) -> Result:
    response = client.post(
        "https://api.brevo.com/v3/smtp/email",
        headers={"api-key": settings.brevo_api_key, "Accept": "application/json"},
        json={
            "sender": {"name": settings.mail_from_name, "email": settings.mail_from},
            "to": [{"email": to}],
            "subject": subject,
            "textContent": body,
        },
    )
    if response.status_code >= 400:
        return False, f"HTTP {response.status_code} {response.text[:300]}"
    return True, response.text[:120]


def _sendgrid(client: httpx.Client, to: str, subject: str, body: str) -> Result:
    response = client.post(
        "https://api.sendgrid.com/v3/mail/send",
        headers={
            "Authorization": f"Bearer {settings.sendgrid_api_key}",
            "Accept": "application/json",
        },
        json={
            "personalizations": [{"to": [{"email": to}]}],
            "from": {"email": settings.mail_from, "name": settings.mail_from_name},
            "subject": subject,
            "content": [{"type": "text/plain", "value": body}],
        },
    )
    # A queued message answers 202 with an empty body.
    if response.status_code >= 300:
        return False, f"HTTP {response.status_code} {response.text[:300]}"
    return True, f"HTTP {response.status_code}"


def _mailjet(client: httpx.Client, to: str, subject: str, body: str) -> Result:
    response = client.post(
        "https://api.mailjet.com/v3.1/send",
        auth=(settings.mailjet_api_key, settings.mailjet_api_secret),
        headers={"Accept": "application/json"},
        json={
            "Messages": [
                {
                    "From": {"Email": settings.mail_from, "Name": settings.mail_from_name},
                    "To": [{"Email": to}],
                    "Subject": subject,
                    "TextPart": body,
                }
            ]
        },
    )
    if response.status_code >= 400:
        return False, f"HTTP {response.status_code} {response.text[:300]}"
    # Mailjet answers 200 even when the message is rejected; the status is in the body.
    try:
        message = response.json()["Messages"][0]
    except (ValueError, KeyError, IndexError):
        return False, f"HTTP {response.status_code} unreadable body {response.text[:200]}"
    if message.get("Status") != "success":
        errors = message.get("Errors") or message
        return False, f"rejected: {str(errors)[:300]}"
    return True, f"HTTP {response.status_code}"


def _smtp2go(client: httpx.Client, to: str, subject: str, body: str) -> Result:
    response = client.post(
        "https://api.smtp2go.com/v3/email/send",
        headers={"Accept": "application/json"},
        json={
            "api_key": settings.smtp2go_api_key,
            "to": [to],
            "sender": f"{settings.mail_from_name} <{settings.mail_from}>",
            "subject": subject,
            "text_body": body,
        },
    )
    if response.status_code >= 400:
        return False, f"HTTP {response.status_code} {response.text[:300]}"
    # SMTP2GO answers 200 with a per-call failure count.
    try:
        data = response.json().get("data", {})
    except ValueError:
        return False, f"HTTP {response.status_code} unreadable body {response.text[:200]}"
    if data.get("failed") or not data.get("succeeded"):
        return False, f"rejected: {str(data)[:300]}"
    return True, f"HTTP {response.status_code}"


SENDERS: dict[str, Callable[[httpx.Client, str, str, str], Result]] = {
    "brevo": _brevo,
    "sendgrid": _sendgrid,
    "mailjet": _mailjet,
    "smtp2go": _smtp2go,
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

    provider = settings.email_provider
    if provider is None:
        logger.warning(
            "No email provider configured - %s code for %s is %s (development only)",
            purpose,
            to,
            code,
        )
        return "logged"

    try:
        with httpx.Client(timeout=20) as client:
            ok, detail = SENDERS[provider](client, to, subject, body)
    except Exception as exc:  # noqa: BLE001 - delivery failure must not leak details
        logger.exception("%s delivery to %s raised", provider, to)
        return "failed"

    if not ok:
        logger.error("%s delivery to %s failed: %s", provider, to, detail)
        return "failed"
    logger.info("%s delivered %s code to %s (%s)", provider, purpose, to, detail)
    return "email"
