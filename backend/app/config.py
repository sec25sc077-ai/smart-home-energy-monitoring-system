"""Application configuration loaded from environment variables.

Secrets are only ever read on the backend. The frontend receives boolean
status flags (e.g. "AI assistant configured: yes/no"), never key material.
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

# Load .env from backend/ first, then the repository root.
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


# Roles understood by the RBAC layer; the bootstrap account must use one of them.
ROLES = ("analyst", "senior_analyst", "admin")


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class Settings:
    """Runtime settings.

    DATABASE_URL supports PostgreSQL (postgresql+psycopg://...) and falls back
    to a local SQLite file when unset, so the prototype runs with zero services.
    """

    def __init__(self) -> None:
        # An empty DATABASE_URL (as shipped in .env.example) must not break the app.
        raw_url = os.getenv("DATABASE_URL", "").strip()
        # Managed hosts (Render, Heroku, Railway) hand out libpq-style URLs, which
        # SQLAlchemy would route to psycopg2. This project ships psycopg 3.
        for prefix in ("postgres://", "postgresql://"):
            if raw_url.startswith(prefix):
                raw_url = "postgresql+psycopg://" + raw_url[len(prefix):]
                break
        self.database_url: str = (
            raw_url or f"sqlite:///{(DATA_DIR / 'trustnet.db').as_posix()}"
        )
        self.gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model: str = (
            os.getenv("GEMINI_MODEL", "").strip() or "gemini-2.0-flash"
        )
        self.gemini_endpoint: str = os.getenv(
            "GEMINI_ENDPOINT", "https://generativelanguage.googleapis.com/v1beta"
        )
        self.secret_key: str = os.getenv(
            "SECRET_KEY", "dev-only-change-me-in-production"
        )
        self.frontend_origin: str = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173")
        self.extra_origins: list[str] = [
            o.strip()
            for o in os.getenv(
                "EXTRA_ORIGINS", "http://127.0.0.1:5173,http://localhost:4173"
            ).split(",")
            if o.strip()
        ]
        self.environment: str = os.getenv("ENVIRONMENT", "development")

        # Risk engine default weights (validated/configurable, see /api/settings).
        self.weight_behaviour: float = _float("RISK_W_BEHAVIOUR", 0.35)
        self.weight_graph: float = _float("RISK_W_GRAPH", 0.30)
        self.weight_temporal: float = _float("RISK_W_TEMPORAL", 0.20)
        self.weight_identity: float = _float("RISK_W_IDENTITY", 0.15)
        self.risk_moderate: float = _float("RISK_THRESHOLD_MODERATE", 40.0)
        self.risk_high: float = _float("RISK_THRESHOLD_HIGH", 60.0)
        self.risk_critical: float = _float("RISK_THRESHOLD_CRITICAL", 78.0)
        self.alert_threshold: float = _float("ALERT_THRESHOLD", 55.0)
        self.if_contamination: float = _float("IF_CONTAMINATION", 0.06)
        self.xgb_threshold: float = _float("XGB_THRESHOLD", 0.5)
        self.autoencoder_enabled: bool = _bool("AUTOENCODER_ENABLED", False)
        self.simulation_interval: float = _float("SIMULATION_INTERVAL_SECONDS", 2.5)
        self.seed_transaction_count: int = _int("SEED_TRANSACTION_COUNT", 9000)

        # First account, created only when the user table is empty. There are no
        # built-in passwords: credentials come from the environment or are
        # generated once and logged.
        self.bootstrap_email: str = os.getenv("BOOTSTRAP_EMAIL", "").strip().lower()
        self.bootstrap_password: str = os.getenv("BOOTSTRAP_PASSWORD", "").strip()
        self.bootstrap_name: str = (
            os.getenv("BOOTSTRAP_NAME", "").strip() or "Platform Administrator"
        )
        role = os.getenv("BOOTSTRAP_ROLE", "").strip().lower() or "admin"
        self.bootstrap_role: str = role if role in ROLES else "admin"

        # Sign-up, email verification and one-time codes.
        self.registration_enabled: bool = _bool("ALLOW_REGISTRATION", True)
        self.require_email_verification: bool = _bool("REQUIRE_EMAIL_VERIFICATION", True)
        self.otp_ttl_minutes: int = _int("OTP_TTL_MINUTES", 10)
        self.otp_max_attempts: int = _int("OTP_MAX_ATTEMPTS", 5)
        self.otp_resend_seconds: int = _int("OTP_RESEND_SECONDS", 60)
        self.mfa_issuer: str = os.getenv("MFA_ISSUER", "").strip() or "Global TrustNet"

        # Outbound mail for verification and reset codes. Every provider below is a
        # plain HTTPS API, because managed hosts commonly block outbound SMTP ports.
        self.email_provider_override: str = (
            os.getenv("EMAIL_PROVIDER", "").strip().lower()
        )
        # One verified sender address is reused by whichever provider is active.
        self.mail_from: str = (
            os.getenv("EMAIL_FROM", "").strip()
            or os.getenv("BREVO_SENDER_EMAIL", "").strip()
        )
        self.mail_from_name: str = (
            os.getenv("EMAIL_FROM_NAME", "").strip()
            or os.getenv("BREVO_SENDER_NAME", "").strip()
            or "Global TrustNet"
        )
        self.smtp2go_api_key: str = os.getenv("SMTP2GO_API_KEY", "").strip()
        self.mailjet_api_key: str = os.getenv("MAILJET_API_KEY", "").strip()
        self.mailjet_api_secret: str = os.getenv("MAILJET_API_SECRET", "").strip()
        self.sendgrid_api_key: str = os.getenv("SENDGRID_API_KEY", "").strip()
        self.brevo_api_key: str = os.getenv("BREVO_API_KEY", "").strip()

    @property
    def email_provider(self) -> str | None:
        """Active provider, or None when no usable credential is configured.

        EMAIL_PROVIDER forces a choice; otherwise the first provider with complete
        credentials wins, so adding a key is enough to switch provider.
        """
        configured = [
            name
            for name, ready in (
                ("smtp2go", bool(self.smtp2go_api_key and self.mail_from)),
                (
                    "mailjet",
                    bool(self.mailjet_api_key and self.mailjet_api_secret and self.mail_from),
                ),
                ("sendgrid", bool(self.sendgrid_api_key and self.mail_from)),
                ("brevo", bool(self.brevo_api_key and self.mail_from)),
            )
            if ready
        ]
        if self.email_provider_override:
            return (
                self.email_provider_override
                if self.email_provider_override in configured
                else None
            )
        return configured[0] if configured else None

    @property
    def email_configured(self) -> bool:
        return self.email_provider is not None

    @property
    def expose_development_codes(self) -> bool:
        """Never echo codes back from a production deployment."""
        return not self.email_configured and self.environment != "production"

    @property
    def ai_configured(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    def public_config(self) -> dict:
        return {
            "environment": self.environment,
            "database": "SQLite (local fallback)" if self.is_sqlite else "PostgreSQL",
            "ai_configured": self.ai_configured,
            "ai_model": self.gemini_model if self.ai_configured else None,
            "frontend_origin": self.frontend_origin,
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
