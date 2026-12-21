"""Pydantic request schemas and validators."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

MOBILE_RE = re.compile(r"^\+?[1-9]\d{9,14}$")
PASSWORD_SPECIAL = re.compile(r"[^A-Za-z0-9]")


def validate_password_strength(password: str) -> str:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if len(password) > 128:
        raise ValueError("Password must be at most 128 characters long.")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must include an uppercase letter.")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must include a lowercase letter.")
    if not re.search(r"\d", password):
        raise ValueError("Password must include a number.")
    if not PASSWORD_SPECIAL.search(password):
        raise ValueError("Password must include a special character.")
    return password


def normalize_mobile(value: str) -> str:
    cleaned = re.sub(r"[\s\-()]", "", value or "")
    if not MOBILE_RE.match(cleaned):
        raise ValueError("Enter a valid mobile number (10 to 15 digits, optional leading +).")
    return cleaned


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #
class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    mobile: str
    password: str
    confirm_password: str
    household_name: str = Field(min_length=2, max_length=120)
    address: str = Field(min_length=5, max_length=255)
    agree_terms: bool

    @field_validator("full_name", "household_name", "address")
    @classmethod
    def _strip(cls, value: str) -> str:
        return value.strip()

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, value: str) -> str:
        return normalize_mobile(value)

    @field_validator("password")
    @classmethod
    def _password(cls, value: str) -> str:
        return validate_password_strength(value)

    @model_validator(mode="after")
    def _check(self) -> "RegisterRequest":
        if self.password != self.confirm_password:
            raise ValueError("Password and confirm password do not match.")
        if not self.agree_terms:
            raise ValueError("You must agree to the Terms of Service and Privacy Policy.")
        return self


class VerifyOTPRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=6)


class ResendOTPRequest(BaseModel):
    email: EmailStr
    purpose: str = "register"


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class HostOTPVerifyRequest(BaseModel):
    challenge: str
    code: str = Field(min_length=6, max_length=6)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=6)
    new_password: str
    confirm_password: str

    @field_validator("new_password")
    @classmethod
    def _password(cls, value: str) -> str:
        return validate_password_strength(value)

    @model_validator(mode="after")
    def _match(self) -> "ResetPasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("Password and confirm password do not match.")
        return self


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str
    confirm_password: str

    @field_validator("new_password")
    @classmethod
    def _password(cls, value: str) -> str:
        return validate_password_strength(value)

    @model_validator(mode="after")
    def _match(self) -> "ChangePasswordRequest":
        if self.new_password != self.confirm_password:
            raise ValueError("Password and confirm password do not match.")
        return self


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = None


class ContactRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    subject: str = Field(default="", max_length=160)
    message: str = Field(min_length=10, max_length=4000)


# --------------------------------------------------------------------------- #
# IoT ingestion
# --------------------------------------------------------------------------- #
class EnergyReadingIn(BaseModel):
    device_id: str = Field(min_length=1, max_length=64)
    sensor_id: str = Field(default="", max_length=64)
    room_id: Optional[int] = None
    household_id: Optional[int] = None
    ts: Optional[datetime] = None
    voltage: float = 230.0
    current: float = 0.0
    power: float = 0.0
    energy_kwh: float = 0.0
    total_kwh: Optional[float] = None
    frequency: Optional[float] = None
    power_factor: Optional[float] = None
    source: Optional[str] = None

    @field_validator("voltage", "current", "power", "energy_kwh")
    @classmethod
    def _finite_non_negative(cls, value: float) -> float:
        if value != value or value in (float("inf"), float("-inf")):
            raise ValueError("Sensor value must be a finite number.")
        if value < 0:
            raise ValueError("Sensor value cannot be negative.")
        if value > 100_000:
            raise ValueError("Sensor value is outside the plausible range.")
        return value


class OccupancyEventIn(BaseModel):
    room_id: int
    device_id: str = ""
    sensor_id: str = ""
    state: str = "motion"
    ts: Optional[datetime] = None
    source: Optional[str] = None

    @field_validator("state")
    @classmethod
    def _state(cls, value: str) -> str:
        v = value.lower().strip()
        if v not in {"motion", "clear", "occupied", "unoccupied", "uncertain"}:
            raise ValueError("state must be motion, clear, occupied, unoccupied or uncertain")
        return v


class BLEEventIn(BaseModel):
    room_id: int
    wearable_id: str = Field(min_length=1, max_length=64)
    receiver_device_id: str = ""
    rssi: int = -70
    ts: Optional[datetime] = None
    source: Optional[str] = None

    @field_validator("rssi")
    @classmethod
    def _rssi(cls, value: int) -> int:
        if value < -120 or value > 20:
            raise ValueError("RSSI must be between -120 and 20 dBm")
        return value


class DeviceStatusIn(BaseModel):
    device_id: str = Field(min_length=1, max_length=64)
    status: str = "online"
    ip_address: Optional[str] = None
    firmware_version: Optional[str] = None
    ts: Optional[datetime] = None

    @field_validator("status")
    @classmethod
    def _status(cls, value: str) -> str:
        v = value.lower().strip()
        if v not in {"online", "offline", "error"}:
            raise ValueError("status must be online, offline or error")
        return v


# --------------------------------------------------------------------------- #
# Resident settings / profile
# --------------------------------------------------------------------------- #
class ProfileUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    mobile: Optional[str] = None

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, value: Optional[str]) -> Optional[str]:
        return normalize_mobile(value) if value else value


class ResidentSettingsUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=100)
    mobile: Optional[str] = None
    household_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    address: Optional[str] = Field(default=None, min_length=5, max_length=255)
    tariff_rate: Optional[float] = Field(default=None, ge=0, le=100)
    monthly_budget: Optional[float] = Field(default=None, ge=0, le=10_000_000)
    wastage_power_threshold_w: Optional[float] = Field(default=None, ge=5, le=20000)
    wastage_duration_seconds: Optional[int] = Field(default=None, ge=5, le=3600)
    occupancy_timeout_seconds: Optional[int] = Field(default=None, ge=10, le=3600)
    baseline_exempt_w: Optional[float] = Field(default=None, ge=0, le=5000)
    high_power_threshold_w: Optional[float] = Field(default=None, ge=100, le=20000)
    notify_in_app: Optional[bool] = None
    notify_email: Optional[bool] = None
    privacy_share_analytics: Optional[bool] = None
    night_start_hour: Optional[int] = Field(default=None, ge=0, le=23)
    night_end_hour: Optional[int] = Field(default=None, ge=0, le=23)

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, value: Optional[str]) -> Optional[str]:
        return normalize_mobile(value) if value else value


class NotificationPrefsUpdate(BaseModel):
    notify_in_app: bool


# --------------------------------------------------------------------------- #
# Host management
# --------------------------------------------------------------------------- #
class HouseholdCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    address: str = Field(min_length=3, max_length=255)
    tariff_rate: float = Field(default=7.5, ge=0, le=1000)
    monthly_budget: float = Field(default=3000, ge=0)
    owner_name: Optional[str] = Field(default=None, max_length=120)
    owner_email: Optional[EmailStr] = None


class HouseholdUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    address: Optional[str] = Field(default=None, min_length=3, max_length=255)
    is_active: Optional[bool] = None
    tariff_rate: Optional[float] = Field(default=None, ge=0, le=1000)
    monthly_budget: Optional[float] = Field(default=None, ge=0)
    wastage_power_threshold_w: Optional[float] = Field(default=None, ge=5, le=20000)
    wastage_duration_seconds: Optional[int] = Field(default=None, ge=5, le=3600)
    occupancy_timeout_seconds: Optional[int] = Field(default=None, ge=10, le=3600)


class ResidentCreate(BaseModel):
    household_id: int
    full_name: str = Field(min_length=2, max_length=120)
    email: Optional[EmailStr] = None
    mobile: Optional[str] = None
    wearable_id: Optional[str] = Field(default=None, max_length=64)

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, value: Optional[str]) -> Optional[str]:
        return normalize_mobile(value) if value else value


class ResidentUpdate(BaseModel):
    household_id: Optional[int] = None
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    email: Optional[EmailStr] = None
    mobile: Optional[str] = None
    is_active: Optional[bool] = None
    wearable_id: Optional[str] = Field(default=None, max_length=64)

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, value: Optional[str]) -> Optional[str]:
        return normalize_mobile(value) if value else value


class UserAdminUpdate(BaseModel):
    is_active: Optional[bool] = None
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    mobile: Optional[str] = None
    household_id: Optional[int] = None
    resident_id: Optional[int] = None
    unlock: Optional[bool] = None

    @field_validator("mobile")
    @classmethod
    def _mobile(cls, value: Optional[str]) -> Optional[str]:
        return normalize_mobile(value) if value else value


class DeviceCreate(BaseModel):
    household_id: int
    device_id: str = Field(min_length=3, max_length=64)
    name: str = Field(min_length=2, max_length=120)
    device_type: str = Field(default="room_node", max_length=32)
    room_id: Optional[int] = None
    firmware_version: str = Field(default="1.0.0", max_length=32)
    sensor_type: Optional[str] = Field(default=None, max_length=32)
    ip_address: Optional[str] = Field(default=None, max_length=64)

    @field_validator("device_id")
    @classmethod
    def _device_id(cls, value: str) -> str:
        cleaned = value.strip().upper().replace(" ", "-")
        if not re.fullmatch(r"[A-Z0-9][A-Z0-9\-_.]{2,63}", cleaned):
            raise ValueError("Device ID may contain letters, numbers, dash, dot and underscore only.")
        return cleaned


class DeviceUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    device_type: Optional[str] = Field(default=None, max_length=32)
    room_id: Optional[int] = None
    firmware_version: Optional[str] = Field(default=None, max_length=32)
    ip_address: Optional[str] = Field(default=None, max_length=64)
    is_active: Optional[bool] = None
    config: Optional[dict[str, Any]] = None


class RoomCreate(BaseModel):
    household_id: int
    name: str = Field(min_length=2, max_length=80)
    room_type: str = Field(default="general", max_length=40)


class RoomUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    room_type: Optional[str] = Field(default=None, max_length=40)
    is_active: Optional[bool] = None


class SensorUpdate(BaseModel):
    room_id: Optional[int] = None
    is_active: Optional[bool] = None
    sensor_type: Optional[str] = Field(default=None, max_length=32)


class HostSystemSettings(BaseModel):
    default_tariff_rate: Optional[float] = Field(default=None, ge=0, le=1000)
    default_monthly_budget: Optional[float] = Field(default=None, ge=0)
    default_wastage_power_threshold_w: Optional[float] = Field(default=None, ge=5, le=20000)
    default_wastage_duration_seconds: Optional[int] = Field(default=None, ge=5, le=3600)
    auto_start_simulation: Optional[bool] = None
    sim_tick_seconds: Optional[float] = Field(default=None, ge=1, le=120)
    login_max_attempts: Optional[int] = Field(default=None, ge=3, le=10)
    login_lock_minutes: Optional[int] = Field(default=None, ge=1, le=120)


# --------------------------------------------------------------------------- #
# Simulation controls
# --------------------------------------------------------------------------- #
class SimulationOccupancy(BaseModel):
    household_id: Optional[int] = None
    room_id: int
    occupied: bool


class SimulationResidentMove(BaseModel):
    household_id: Optional[int] = None
    resident_id: int
    room_id: Optional[int] = None


class SimulationPowerSpike(BaseModel):
    household_id: Optional[int] = None
    room_id: int
    watts: float = Field(default=1500, ge=50, le=15000)
    duration_seconds: int = Field(default=60, ge=5, le=3600)


class SimulationDisconnect(BaseModel):
    household_id: Optional[int] = None
    device_id: str
    offline: bool = True


class SimulationWastage(BaseModel):
    household_id: Optional[int] = None
    room_id: int
    power_w: float = Field(default=450, ge=50, le=15000)


class SimulationControl(BaseModel):
    household_id: Optional[int] = None


# --------------------------------------------------------------------------- #
# Status updates
# --------------------------------------------------------------------------- #
class WastageStatusUpdate(BaseModel):
    status: str

    @field_validator("status")
    @classmethod
    def _status(cls, value: str) -> str:
        v = value.lower().strip()
        if v not in {"open", "acknowledged", "resolved", "dismissed"}:
            raise ValueError("status must be open, acknowledged, resolved or dismissed")
        return v


class RecommendationUpdate(BaseModel):
    status: str

    @field_validator("status")
    @classmethod
    def _status(cls, value: str) -> str:
        v = value.lower().strip()
        if v not in {"active", "applied", "dismissed"}:
            raise ValueError("status must be active, applied or dismissed")
        return v
