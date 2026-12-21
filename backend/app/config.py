"""Application configuration loaded from environment variables.

Secrets are read only on the backend. The frontend receives status flags
(such as whether email delivery is configured), never keys.
"""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent
DATA_DIR = BACKEND_DIR / "data"
MODEL_DIR = DATA_DIR / "models"
DATA_DIR.mkdir(parents=True, exist_ok=True)
MODEL_DIR.mkdir(parents=True, exist_ok=True)

load_dotenv(BACKEND_DIR / ".env")
load_dotenv(PROJECT_DIR / ".env")


def _float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _csv(name: str, default: str) -> list[str]:
    return [item.strip() for item in os.getenv(name, default).split(",") if item.strip()]


class Settings:
    def __init__(self) -> None:
        raw_url = os.getenv("DATABASE_URL", "").strip()
        for prefix in ("postgres://", "postgresql://"):
            if raw_url.startswith(prefix):
                raw_url = "postgresql+psycopg://" + raw_url[len(prefix):]
                break
        self.database_url: str = raw_url or f"sqlite:///{(DATA_DIR / 'smarthome.db').as_posix()}"
        self.environment: str = os.getenv("ENVIRONMENT", "development").strip().lower()
        self.is_production: bool = self.environment == "production"
        self.secret_key: str = os.getenv("SECRET_KEY", "").strip() or "dev-only-change-me-in-production"
        self.frontend_origin: str = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173").strip().rstrip("/")
        self.extra_origins: list[str] = _csv(
            "EXTRA_ORIGINS", "http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173"
        )
        self.allow_origin_regex: str = os.getenv("ALLOW_ORIGIN_REGEX", r"https://[a-z0-9-]+\.vercel\.app").strip()
        self.api_docs_enabled: bool = _bool("API_DOCS_ENABLED", True)

        # Access and refresh sessions
        self.access_token_minutes: int = _int("ACCESS_TOKEN_MINUTES", 30)
        self.refresh_token_days: int = _int("REFRESH_TOKEN_DAYS", 30)
        self.cookie_samesite: str = os.getenv(
            "COOKIE_SAMESITE", "none" if self.is_production else "lax"
        ).strip().lower()
        self.cookie_secure: bool = _bool("COOKIE_SECURE", self.is_production or self.cookie_samesite == "none")
        self.cookie_name: str = "sh_refresh"

        # OTP policy
        self.otp_ttl_minutes: int = _int("OTP_TTL_MINUTES", 5)
        self.otp_max_attempts: int = _int("OTP_MAX_ATTEMPTS", 5)
        self.otp_resend_seconds: int = _int("OTP_RESEND_SECONDS", 60)
        self.login_max_attempts: int = _int("LOGIN_MAX_ATTEMPTS", 5)
        self.login_lock_minutes: int = _int("LOGIN_LOCK_MINUTES", 15)
        self.host_login_max_attempts: int = _int("HOST_LOGIN_MAX_ATTEMPTS", 3)

        # Bootstrap owner (server-side only). No public host registration exists.
        self.host_email: str = os.getenv("HOST_EMAIL", "").strip().lower()
        self.host_password: str = os.getenv("HOST_PASSWORD", "").strip()
        self.host_name: str = os.getenv("HOST_NAME", "Platform Owner").strip() or "Platform Owner"
        self.allow_registration: bool = _bool("ALLOW_REGISTRATION", True)

        # Transactional email. HTTP API providers are preferred because managed
        # hosts often block outbound SMTP ports. SMTP is also supported.
        self.email_provider_override: str = os.getenv("EMAIL_PROVIDER", "").strip().lower()
        self.mail_from: str = os.getenv("EMAIL_FROM", "").strip()
        self.mail_from_name: str = os.getenv("EMAIL_FROM_NAME", "WattWise Smart Energy").strip() or "WattWise Smart Energy"
        self.resend_api_key: str = os.getenv("RESEND_API_KEY", "").strip()
        self.sendgrid_api_key: str = os.getenv("SENDGRID_API_KEY", "").strip()
        self.brevo_api_key: str = os.getenv("BREVO_API_KEY", "").strip()
        self.smtp2go_api_key: str = os.getenv("SMTP2GO_API_KEY", "").strip()
        self.mailjet_api_key: str = os.getenv("MAILJET_API_KEY", "").strip()
        self.mailjet_api_secret: str = os.getenv("MAILJET_API_SECRET", "").strip()
        self.smtp_host: str = os.getenv("SMTP_HOST", "").strip()
        self.smtp_port: int = _int("SMTP_PORT", 587)
        self.smtp_user: str = os.getenv("SMTP_USER", "").strip()
        self.smtp_password: str = os.getenv("SMTP_PASSWORD", "").strip()
        self.smtp_ssl: bool = _bool("SMTP_SSL", self.smtp_port == 465)
        self.smtp_starttls: bool = _bool("SMTP_STARTTLS", not self.smtp_ssl)

        # IoT ingestion
        self.iot_api_key: str = os.getenv("IOT_API_KEY", "").strip()
        self.mqtt_broker_url: str = os.getenv("MQTT_BROKER_URL", "").strip()
        self.mqtt_username: str = os.getenv("MQTT_USERNAME", "").strip()
        self.mqtt_password: str = os.getenv("MQTT_PASSWORD", "").strip()
        self.mqtt_topic_prefix: str = os.getenv("MQTT_TOPIC_PREFIX", "home").strip() or "home"
        self.mqtt_enabled: bool = _bool("MQTT_ENABLED", bool(self.mqtt_broker_url))

        # Simulation and occupancy defaults
        self.auto_start_simulation: bool = _bool("AUTO_START_SIMULATION", True)
        self.sim_tick_seconds: float = _float("SIM_TICK_SECONDS", 4.0)
        self.occupancy_timeout_seconds: int = _int("OCCUPANCY_TIMEOUT_SECONDS", 180)
        self.ble_presence_ttl_seconds: int = _int("BLE_PRESENCE_TTL_SECONDS", 150)
        self.default_tariff: float = _float("DEFAULT_TARIFF_RATE", 7.5)
        self.default_currency: str = os.getenv("DEFAULT_CURRENCY", "INR").strip() or "INR"
        self.default_monthly_budget: float = _float("DEFAULT_MONTHLY_BUDGET", 3000.0)
        self.default_wastage_threshold_w: float = _float("WASTAGE_POWER_THRESHOLD_W", 80.0)
        self.default_wastage_duration_seconds: int = _int("WASTAGE_DURATION_SECONDS", 45)
        self.if_contamination: float = _float("IF_CONTAMINATION", 0.05)
        self.seed_demo_data: bool = _bool("SEED_DEMO_DATA", True)

    @property
    def email_provider(self) -> str | None:
        configured: list[str] = []
        if self.resend_api_key and self.mail_from:
            configured.append("resend")
        if self.sendgrid_api_key and self.mail_from:
            configured.append("sendgrid")
        if self.brevo_api_key and self.mail_from:
            configured.append("brevo")
        if self.smtp2go_api_key and self.mail_from:
            configured.append("smtp2go")
        if self.mailjet_api_key and self.mailjet_api_secret and self.mail_from:
            configured.append("mailjet")
        if self.smtp_host and self.mail_from and self.smtp_user and self.smtp_password:
            configured.append("smtp")
        if not configured:
            # SMTP relay without auth (for example a local MailHog catcher).
            if self.smtp_host and self.mail_from and not self.is_production:
                return "smtp"
            return None
        if self.email_provider_override:
            return self.email_provider_override if self.email_provider_override in configured else None
        return configured[0]

    @property
    def email_configured(self) -> bool:
        return self.email_provider is not None

    @property
    def expose_development_codes(self) -> bool:
        """Development-only email testing mode. Never true in production or when email is configured."""
        return not self.email_configured and not self.is_production

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    def public_config(self) -> dict:
        return {
            "environment": self.environment,
            "email_provider": self.email_provider,
            "email_configured": self.email_configured,
            "dev_codes_exposed": self.expose_development_codes,
            "iot_api_key_required": bool(self.iot_api_key),
            "mqtt_enabled": self.mqtt_enabled,
            "simulation_auto_start": self.auto_start_simulation,
            "cookie_samesite": self.cookie_samesite,
            "cookie_secure": self.cookie_secure,
            "registration_enabled": self.allow_registration,
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
