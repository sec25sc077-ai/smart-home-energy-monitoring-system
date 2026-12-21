"""Transactional email delivery for OTP codes and alert notifications.

Supported providers (first configured wins, or EMAIL_PROVIDER forces one):
  resend   -> HTTPS API (RESEND_API_KEY)
  sendgrid -> HTTPS API (SENDGRID_API_KEY)
  brevo    -> HTTPS API (BREVO_API_KEY)
  smtp2go  -> HTTPS API (SMTP2GO_API_KEY)
  mailjet  -> HTTPS API (MAILJET_API_KEY + MAILJET_API_SECRET)
  smtp     -> SMTP / STARTTLS / SSL (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD)

When no provider is configured in development, the email is written to the
server log and reported as "dev_logged" so local testing still works. In
production a missing provider is a delivery failure, never a silent success.
"""
from __future__ import annotations

import html
import logging
import smtplib
import ssl
from email.message import EmailMessage

import httpx

from app.config import settings

logger = logging.getLogger("smarthome.email")

BRAND = settings.mail_from_name


def _text_email(title: str, body: str, footer: str = "") -> str:
    return f"{title}\n\n{body}\n\n{footer}\n— {BRAND}\n"


def _html_email(title: str, paragraphs: list[str], highlight: str | None = None, footer: str = "") -> str:
    parts = [
        f"<h2 style='margin:0 0 12px;color:#0B1426'>{html.escape(title)}</h2>",
    ]
    for p in paragraphs:
        parts.append(f"<p style='margin:0 0 12px;color:#334155;line-height:1.6'>{html.escape(p)}</p>")
    if highlight:
        parts.append(
            "<div style='margin:18px 0;padding:14px 18px;background:#eef5ff;border:1px solid #bfdbfe;"
            "border-radius:10px;font-size:30px;letter-spacing:8px;font-weight:700;color:#0B1426;"
            f"text-align:center;font-family:monospace'>{html.escape(highlight)}</div>"
        )
    if footer:
        parts.append(f"<p style='margin:16px 0 0;font-size:12px;color:#64748b'>{html.escape(footer)}</p>")
    return (
        "<div style='background:#f1f5f9;padding:24px;font-family:Segoe UI,Arial,sans-serif'>"
        "<div style='max-width:560px;margin:0 auto;background:#ffffff;border-radius:14px;padding:28px;"
        "border:1px solid #e2e8f0'>"
        "<div style='font-size:13px;font-weight:700;color:#1677FF;letter-spacing:1px;margin-bottom:14px'>"
        f"{html.escape(BRAND.upper())}</div>"
        + "".join(parts)
        + "</div></div>"
    )


def _post(url: str, headers: dict, payload: dict, timeout: int = 20) -> httpx.Response:
    with httpx.Client(timeout=timeout) as client:
        return client.post(url, headers=headers, json=payload)


def _resend(to: str, subject: str, text: str, html_body: str) -> tuple[bool, str]:
    r = _post(
        "https://api.resend.com/emails",
        {"Authorization": f"Bearer {settings.resend_api_key}", "Content-Type": "application/json"},
        {
            "from": f"{settings.mail_from_name} <{settings.mail_from}>",
            "to": [to],
            "subject": subject,
            "text": text,
            "html": html_body,
        },
    )
    if r.status_code >= 400:
        return False, f"HTTP {r.status_code} {r.text[:250]}"
    return True, f"HTTP {r.status_code}"


def _sendgrid(to: str, subject: str, text: str, html_body: str) -> tuple[bool, str]:
    r = _post(
        "https://api.sendgrid.com/v3/mail/send",
        {"Authorization": f"Bearer {settings.sendgrid_api_key}", "Content-Type": "application/json"},
        {
            "personalizations": [{"to": [{"email": to}]}],
            "from": {"email": settings.mail_from, "name": settings.mail_from_name},
            "subject": subject,
            "content": [{"type": "text/plain", "value": text}, {"type": "text/html", "value": html_body}],
        },
    )
    if r.status_code >= 300:
        return False, f"HTTP {r.status_code} {r.text[:250]}"
    return True, f"HTTP {r.status_code}"


def _brevo(to: str, subject: str, text: str, html_body: str) -> tuple[bool, str]:
    r = _post(
        "https://api.brevo.com/v3/smtp/email",
        {"api-key": settings.brevo_api_key, "Content-Type": "application/json"},
        {
            "sender": {"name": settings.mail_from_name, "email": settings.mail_from},
            "to": [{"email": to}],
            "subject": subject,
            "textContent": text,
            "htmlContent": html_body,
        },
    )
    if r.status_code >= 400:
        return False, f"HTTP {r.status_code} {r.text[:250]}"
    return True, f"HTTP {r.status_code}"


def _smtp2go(to: str, subject: str, text: str, html_body: str) -> tuple[bool, str]:
    r = _post(
        "https://api.smtp2go.com/v3/email/send",
        {"Content-Type": "application/json"},
        {
            "api_key": settings.smtp2go_api_key,
            "to": [to],
            "sender": f"{settings.mail_from_name} <{settings.mail_from}>",
            "subject": subject,
            "text_body": text,
            "html_body": html_body,
        },
    )
    if r.status_code >= 400:
        return False, f"HTTP {r.status_code} {r.text[:250]}"
    try:
        data = r.json().get("data", {})
    except ValueError:
        return False, f"HTTP {r.status_code} unreadable body"
    if data.get("failed") or not data.get("succeeded"):
        return False, f"rejected: {str(data)[:250]}"
    return True, f"HTTP {r.status_code}"


def _mailjet(to: str, subject: str, text: str, html_body: str) -> tuple[bool, str]:
    r = _post(
        "https://api.mailjet.com/v3.1/send",
        {"Content-Type": "application/json"},
        {
            "Messages": [
                {
                    "From": {"Email": settings.mail_from, "Name": settings.mail_from_name},
                    "To": [{"Email": to}],
                    "Subject": subject,
                    "TextPart": text,
                    "HTMLPart": html_body,
                }
            ]
        },
    )
    # Mailjet uses HTTP Basic auth with API key / secret.
    if r.status_code == 401:
        with httpx.Client(timeout=20, auth=(settings.mailjet_api_key, settings.mailjet_api_secret)) as client:
            r = client.post(
                "https://api.mailjet.com/v3.1/send",
                headers={"Content-Type": "application/json"},
                json={
                    "Messages": [
                        {
                            "From": {"Email": settings.mail_from, "Name": settings.mail_from_name},
                            "To": [{"Email": to}],
                            "Subject": subject,
                            "TextPart": text,
                            "HTMLPart": html_body,
                        }
                    ]
                },
            )
    if r.status_code >= 400:
        return False, f"HTTP {r.status_code} {r.text[:250]}"
    try:
        message = r.json()["Messages"][0]
    except (ValueError, KeyError, IndexError):
        return False, f"HTTP {r.status_code} unreadable body"
    if message.get("Status") != "success":
        return False, f"rejected: {str(message)[:250]}"
    return True, f"HTTP {r.status_code}"


def _smtp(to: str, subject: str, text: str, html_body: str) -> tuple[bool, str]:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{settings.mail_from_name} <{settings.mail_from}>"
    msg["To"] = to
    msg.set_content(text)
    msg.add_alternative(html_body, subtype="html")
    try:
        if settings.smtp_ssl:
            context = ssl.create_default_context()
            with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=20, context=context) as server:
                if settings.smtp_user:
                    server.login(settings.smtp_user, settings.smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as server:
                server.ehlo()
                if settings.smtp_starttls:
                    server.starttls(context=ssl.create_default_context())
                    server.ehlo()
                if settings.smtp_user:
                    server.login(settings.smtp_user, settings.smtp_password)
                server.send_message(msg)
        return True, f"smtp {settings.smtp_host}:{settings.smtp_port}"
    except Exception as exc:  # noqa: BLE001
        return False, f"smtp error: {type(exc).__name__}"


SENDERS = {
    "resend": _resend,
    "sendgrid": _sendgrid,
    "brevo": _brevo,
    "smtp2go": _smtp2go,
    "mailjet": _mailjet,
    "smtp": _smtp,
}


def send_email(to: str, subject: str, text: str, html_body: str | None = None) -> tuple[str, str | None]:
    """Deliver an email. Returns (status, error) where status is one of
    sent | failed | dev_logged. Never raises and never logs secrets."""
    provider = settings.email_provider
    if provider is None:
        if settings.is_production:
            logger.error("Email provider is not configured; cannot deliver message to %s", to)
            return "failed", "Email delivery is not configured on this server."
        logger.warning("DEV EMAIL (no provider configured) to=%s subject=%s\n%s", to, subject, text)
        return "dev_logged", None
    try:
        ok, detail = SENDERS[provider](to, subject, text, html_body or _html_email(subject, [text]))
    except Exception as exc:  # noqa: BLE001
        logger.exception("%s email delivery raised for %s", provider, to)
        return "failed", f"{provider} request failed ({type(exc).__name__})"
    if not ok:
        logger.error("%s email delivery to %s failed: %s", provider, to, detail[:300])
        # Keep the stored error short and free of provider keys.
        return "failed", f"{provider} rejected the message ({detail[:120]})"
    logger.info("%s delivered '%s' to %s (%s)", provider, subject, to, detail)
    return "sent", None


def send_otp_email(to: str, code: str, purpose: str, name: str = "") -> tuple[str, str | None]:
    purpose_labels = {
        "register": "Verify your email address",
        "host_login": "Host sign-in verification code",
        "password_reset": "Reset your password",
    }
    title = purpose_labels.get(purpose, "Your verification code")
    minutes = settings.otp_ttl_minutes
    greeting = f"Hello {name}," if name else "Hello,"
    text = _text_email(
        title,
        f"{greeting}\n\nYour {BRAND} verification code is: {code}\n\n"
        f"This code expires in {minutes} minutes and can be used once. "
        "If you did not request this code, ignore this email and consider changing your password.",
        "For your security, never share this code with anyone.",
    )
    html_body = _html_email(
        title,
        [
            greeting,
            f"Use this one-time code to continue. It expires in {minutes} minutes and can be used only once.",
        ],
        highlight=code,
        footer="If you did not request this code, ignore this email. Never share this code with anyone.",
    )
    return send_email(to, f"{title} — {BRAND}", text, html_body)


def send_alert_email(to: str, title: str, message: str, action: str = "") -> tuple[str, str | None]:
    paragraphs = [message]
    if action:
        paragraphs.append(f"Suggested action: {action}")
    paragraphs.append("Open your dashboard to review this alert and its history.")
    text = _text_email(title, message + (f"\n\nSuggested action: {action}" if action else ""), "Open your dashboard to review this alert.")
    html_body = _html_email(title, paragraphs, footer="You receive this email because energy alerts are enabled for your household.")
    return send_email(to, f"[Energy Alert] {title} — {BRAND}", text, html_body)
