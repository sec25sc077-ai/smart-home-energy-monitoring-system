"""Pydantic request/response schemas."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #
class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=1, max_length=200)
    # Which door the browser used: the host (operator) console or the user
    # workspace. Omitted means "no portal check" for non-browser clients.
    portal: Literal["host", "user"] | None = None


class UserOut(ORMModel):
    email: str
    name: str
    role: str
    email_verified: bool = False
    mfa_enabled: bool = False


class LoginResponse(BaseModel):
    token: str | None = None
    user: UserOut
    expires_in: int = 0
    mfa_required: bool = False
    challenge: str | None = None


class RegisterRequest(BaseModel):
    email: str = Field(min_length=5, max_length=200)
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=10, max_length=200)

    @field_validator("email")
    @classmethod
    def _email_shape(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned or cleaned.startswith("@") or cleaned.endswith("@"):
            raise ValueError("Enter a valid email address")
        return cleaned


class AuthMessage(BaseModel):
    message: str
    delivery: str | None = None
    dev_code: str | None = None


class VerifyEmailRequest(BaseModel):
    email: str = Field(min_length=5, max_length=200)
    code: str = Field(min_length=4, max_length=10)


class ResendCodeRequest(BaseModel):
    email: str = Field(min_length=5, max_length=200)
    purpose: Literal["email_verify", "password_reset"] = "email_verify"


class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=5, max_length=200)


class ResetPasswordRequest(BaseModel):
    email: str = Field(min_length=5, max_length=200)
    code: str = Field(min_length=4, max_length=10)
    new_password: str = Field(min_length=10, max_length=200)


class MfaChallengeRequest(BaseModel):
    challenge: str = Field(min_length=10, max_length=4000)
    code: str = Field(min_length=6, max_length=10)


class MfaSetupRequest(BaseModel):
    password: str = Field(min_length=1, max_length=200)


class MfaSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str
    mfa_enabled: bool


class MfaEnableRequest(BaseModel):
    code: str = Field(min_length=6, max_length=10)


class MfaDisableRequest(BaseModel):
    password: str = Field(min_length=1, max_length=200)
    code: str = Field(min_length=6, max_length=10)


# --------------------------------------------------------------------------- #
# Accounts
# --------------------------------------------------------------------------- #
class AccountOut(ORMModel):
    id: str
    holder_name: str
    account_type: str
    country: str
    city: str
    currency: str
    opened_at: datetime
    kyc_status: str
    verified_income: float
    available_funds: float
    savings: float
    source_of_funds: str
    status: str


class ProfileOut(ORMModel):
    account_id: str
    avg_amount: float
    median_amount: float
    mad_amount: float
    std_amount: float
    max_usual_amount: float
    ewm_amount: float
    txn_count: int
    daily_count: int
    weekly_count: int
    monthly_count: int
    unique_recipients: int
    recipient_diversity: float
    last_activity_at: datetime | None
    updated_at: datetime


class TransactionOut(ORMModel):
    id: str
    sender_id: str
    receiver_id: str
    amount: float
    currency: str
    sender_country: str
    receiver_country: str
    timestamp: datetime
    tx_type: str
    channel: str
    status: str
    is_cross_border: bool
    scenario: str
    integrity_hash: str
    risk_score: float | None
    risk_category: str | None


class TransactionCreate(BaseModel):
    sender_id: str = Field(min_length=2, max_length=32)
    receiver_id: str = Field(min_length=2, max_length=32)
    amount: float = Field(gt=0, le=100_000_000)
    currency: str = Field(default="USD", max_length=8)
    tx_type: Literal["transfer", "wire", "card", "cash_deposit", "crypto"] = "transfer"
    channel: str = Field(default="api", max_length=32)
    notes: str = Field(default="", max_length=500)
    timestamp: datetime | None = None

    @field_validator("sender_id", "receiver_id")
    @classmethod
    def strip_ids(cls, value: str) -> str:
        return value.strip()


# --------------------------------------------------------------------------- #
# Analysis / risk
# --------------------------------------------------------------------------- #
class TransactionAnalyzeRequest(BaseModel):
    transaction_id: str | None = None
    sender_id: str | None = None
    receiver_id: str | None = None
    amount: float | None = Field(default=None, gt=0)
    currency: str = "USD"
    tx_type: str = "transfer"


class ReasonOut(BaseModel):
    code: str
    label: str
    detail: str
    weight: float = 0.0


class AssessmentOut(BaseModel):
    account_id: str
    transaction_id: str | None = None
    behaviour_score: float
    graph_score: float
    temporal_score: float
    identity_score: float
    overall: float
    category: str
    weights: dict[str, float]
    reasons: list[ReasonOut] = []
    features: dict[str, Any] = {}
    model_outputs: dict[str, Any] = {}
    created_at: datetime | None = None


class AlertOut(ORMModel):
    id: str
    account_id: str
    transaction_id: str | None
    risk_score: float
    category: str
    status: str
    title: str
    summary: str
    reasons: list
    factors: dict
    transaction_ids: list
    model_version: str
    created_at: datetime
    updated_at: datetime


class AlertStatusUpdate(BaseModel):
    status: Literal["open", "reviewing", "escalated", "closed"]


# --------------------------------------------------------------------------- #
# Simulation
# --------------------------------------------------------------------------- #
class ScenarioRequest(BaseModel):
    scenario: Literal["A", "B", "C", "D", "E", "F", "G", "H"] | None = None
    scenario_pack: Literal["mixed", "normal", "suspicious", "cross_border"] = "mixed"


class SimulationStatus(BaseModel):
    running: bool
    paused: bool
    scenario_pack: str
    generated: int
    started_at: str | None
    interval_seconds: float
    last_transaction_id: str | None
    active_scenario: str | None


# --------------------------------------------------------------------------- #
# Assistant
# --------------------------------------------------------------------------- #
class ExplainRequest(BaseModel):
    account_id: str | None = None
    alert_id: str | None = None
    transaction_id: str | None = None
    question: str | None = Field(default=None, max_length=1000)


class InvestigateRequest(BaseModel):
    alert_id: str | None = None
    account_id: str | None = None
    question: str = Field(default="Summarise the current investigation.", max_length=1000)


class AssistantResponse(BaseModel):
    answer: str
    source: Literal["gemini", "local_fallback"]
    model: str | None = None
    context_summary: str
    disclaimer: str
    generated_at: datetime


# --------------------------------------------------------------------------- #
# Settings
# --------------------------------------------------------------------------- #
class RiskWeights(BaseModel):
    behaviour: float = Field(ge=0, le=1)
    graph: float = Field(ge=0, le=1)
    temporal: float = Field(ge=0, le=1)
    identity: float = Field(ge=0, le=1)


class ThresholdSettings(BaseModel):
    moderate: float = Field(ge=0, le=100)
    high: float = Field(ge=0, le=100)
    critical: float = Field(ge=0, le=100)
    alert_threshold: float = Field(ge=0, le=100)


class SettingsUpdate(BaseModel):
    weights: RiskWeights | None = None
    thresholds: ThresholdSettings | None = None
    simulation_interval_seconds: float | None = Field(default=None, ge=0.5, le=60)


class SettingsOut(BaseModel):
    weights: dict[str, float]
    thresholds: dict[str, float]
    simulation_interval_seconds: float
    ai_configured: bool
    ai_model: str | None
    database: str
    environment: str
    updated_at: datetime | None = None
