"""Relational data model for the Smart Home Energy Monitoring system."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.db import Base

PK = BigInteger().with_variant(Integer, "sqlite")


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Role(Base):
    __tablename__ = "roles"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    description: Mapped[str] = mapped_column(String(160), default="")


class Household(Base):
    __tablename__ = "households"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    address: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    created_by_user_id: Mapped[Optional[int]] = mapped_column(PK, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    simulation_status: Mapped[str] = mapped_column(String(16), default="stopped", nullable=False)
    simulation_tick: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    simulation_last_tick_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    settings: Mapped[Optional["HouseholdSettings"]] = relationship(back_populates="household", uselist=False, cascade="all, delete-orphan")
    rooms: Mapped[list["Room"]] = relationship(back_populates="household")
    residents: Mapped[list["Resident"]] = relationship(back_populates="household")
    devices: Mapped[list["ESP32Device"]] = relationship(back_populates="household")


class HouseholdSettings(Base):
    __tablename__ = "household_settings"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), unique=True, nullable=False)
    tariff_rate: Mapped[float] = mapped_column(Float, default=7.5, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    monthly_budget: Mapped[float] = mapped_column(Float, default=3000.0, nullable=False)
    wastage_power_threshold_w: Mapped[float] = mapped_column(Float, default=80.0, nullable=False)
    wastage_duration_seconds: Mapped[int] = mapped_column(Integer, default=45, nullable=False)
    occupancy_timeout_seconds: Mapped[int] = mapped_column(Integer, default=180, nullable=False)
    ble_presence_ttl_seconds: Mapped[int] = mapped_column(Integer, default=150, nullable=False)
    baseline_exempt_w: Mapped[float] = mapped_column(Float, default=25.0, nullable=False)
    night_start_hour: Mapped[int] = mapped_column(Integer, default=22, nullable=False)
    night_end_hour: Mapped[int] = mapped_column(Integer, default=6, nullable=False)
    high_power_threshold_w: Mapped[float] = mapped_column(Float, default=2000.0, nullable=False)
    notify_in_app: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notify_email: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    privacy_share_analytics: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    household: Mapped["Household"] = relationship(back_populates="settings")


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    mobile: Mapped[str] = mapped_column(String(24), default="", nullable=False)
    role_id: Mapped[int] = mapped_column(Integer, ForeignKey("roles.id"), nullable=False)
    household_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("households.id"), nullable=True, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    email_verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    failed_login_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    notify_email: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    notify_in_app: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    role: Mapped["Role"] = relationship(lazy="joined")
    household: Mapped[Optional["Household"]] = relationship()
    resident: Mapped[Optional["Resident"]] = relationship(back_populates="user", foreign_keys="Resident.user_id")


class Resident(Base):
    __tablename__ = "residents"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("users.id", ondelete="SET NULL"), unique=True, nullable=True)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    mobile: Mapped[str] = mapped_column(String(24), default="", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    household: Mapped["Household"] = relationship(back_populates="residents")
    user: Mapped[Optional["User"]] = relationship(back_populates="resident", foreign_keys=[user_id])
    wearable: Mapped[Optional["Wearable"]] = relationship(back_populates="resident", uselist=False, cascade="all, delete-orphan")


class Room(Base):
    __tablename__ = "rooms"
    __table_args__ = (UniqueConstraint("household_id", "name", name="uq_room_household_name"),)
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    room_type: Mapped[str] = mapped_column(String(40), default="general", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    occupancy_status: Mapped[str] = mapped_column(String(16), default="unknown", nullable=False)
    last_motion_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    occupancy_changed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    household: Mapped["Household"] = relationship(back_populates="rooms")


class Wearable(Base):
    __tablename__ = "wearables"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    resident_id: Mapped[int] = mapped_column(PK, ForeignKey("residents.id", ondelete="CASCADE"), unique=True, nullable=False)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    wearable_id: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    battery_pct: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    last_detected_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)

    resident: Mapped["Resident"] = relationship(back_populates="wearable")


class ESP32Device(Base):
    __tablename__ = "esp32_devices"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True, index=True)
    device_id: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    device_type: Mapped[str] = mapped_column(String(32), default="room_node", nullable=False)
    firmware_version: Mapped[str] = mapped_column(String(32), default="1.0.0", nullable=False)
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="offline", nullable=False)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_sync_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    household: Mapped["Household"] = relationship(back_populates="devices")
    sensors: Mapped[list["EnergySensor"]] = relationship(back_populates="device", cascade="all, delete-orphan")
    configuration: Mapped[Optional["DeviceConfiguration"]] = relationship(back_populates="device", uselist=False, cascade="all, delete-orphan")


class DeviceConfiguration(Base):
    __tablename__ = "device_configurations"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    esp32_device_id: Mapped[int] = mapped_column(PK, ForeignKey("esp32_devices.id", ondelete="CASCADE"), unique=True, nullable=False)
    config_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    updated_by: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)

    device: Mapped["ESP32Device"] = relationship(back_populates="configuration")


class EnergySensor(Base):
    __tablename__ = "energy_sensors"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True, index=True)
    esp32_device_id: Mapped[int] = mapped_column(PK, ForeignKey("esp32_devices.id", ondelete="CASCADE"), nullable=False)
    sensor_id: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    sensor_type: Mapped[str] = mapped_column(String(32), default="pzem004t", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="unknown", nullable=False)
    last_reading_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)

    device: Mapped["ESP32Device"] = relationship(back_populates="sensors")
    room: Mapped[Optional["Room"]] = relationship()


class EnergyReading(Base):
    __tablename__ = "energy_readings"
    __table_args__ = (
        Index("ix_readings_household_ts", "household_id", "ts"),
        Index("ix_readings_room_ts", "room_id", "ts"),
        Index("ix_readings_device_ts", "device_id", "ts"),
    )
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), nullable=False)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    device_ref: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("esp32_devices.id", ondelete="SET NULL"), nullable=True)
    sensor_ref: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("energy_sensors.id", ondelete="SET NULL"), nullable=True)
    device_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    sensor_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    ts: Mapped[datetime] = mapped_column(DateTime, index=True, nullable=False)
    voltage: Mapped[float] = mapped_column(Float, default=230.0, nullable=False)
    current_a: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    power_w: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    energy_kwh: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    total_kwh: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    frequency: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    power_factor: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(16), default="hardware", nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class OccupancyEvent(Base):
    __tablename__ = "occupancy_events"
    __table_args__ = (Index("ix_occupancy_room_ts", "room_id", "ts"),)
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    room_id: Mapped[int] = mapped_column(PK, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    device_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    sensor_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    state: Mapped[str] = mapped_column(String(16), nullable=False)
    ts: Mapped[datetime] = mapped_column(DateTime, index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), default="hardware", nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class BLEDetectionEvent(Base):
    __tablename__ = "ble_detection_events"
    __table_args__ = (
        Index("ix_ble_room_ts", "room_id", "ts"),
        Index("ix_ble_resident_ts", "resident_id", "ts"),
    )
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), nullable=False)
    room_id: Mapped[int] = mapped_column(PK, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    wearable_id: Mapped[str] = mapped_column(String(64), nullable=False)
    resident_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("residents.id", ondelete="SET NULL"), nullable=True)
    receiver_device_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    rssi: Mapped[int] = mapped_column(Integer, default=-70, nullable=False)
    ts: Mapped[datetime] = mapped_column(DateTime, index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(16), default="hardware", nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class EnergyAttribution(Base):
    __tablename__ = "energy_attributions"
    __table_args__ = (
        Index("ix_attr_resident_ts", "resident_id", "ts"),
        Index("ix_attr_reading", "reading_id"),
    )
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    reading_id: Mapped[int] = mapped_column(PK, ForeignKey("energy_readings.id", ondelete="CASCADE"), nullable=False)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), nullable=False)
    resident_id: Mapped[int] = mapped_column(PK, ForeignKey("residents.id", ondelete="CASCADE"), nullable=False)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    ts: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    energy_kwh: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    share_ratio: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    attribution_type: Mapped[str] = mapped_column(String(16), default="individual", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class WastageEvent(Base):
    __tablename__ = "wastage_events"
    __table_args__ = (Index("ix_wastage_household_ts", "household_id", "detected_at"),)
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), nullable=False)
    room_id: Mapped[int] = mapped_column(PK, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    detected_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    power_w: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    duration_seconds: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    occupancy_status: Mapped[str] = mapped_column(String(16), default="unoccupied", nullable=False)
    detection_reason: Mapped[str] = mapped_column(Text, default="", nullable=False)
    trigger: Mapped[str] = mapped_column(String(16), default="rule", nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="medium", nullable=False)
    recommended_action: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="open", nullable=False)
    estimated_wasted_kwh: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    estimated_cost: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    anomaly_score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    resolved_by: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class EnergyPrediction(Base):
    __tablename__ = "energy_predictions"
    __table_args__ = (Index("ix_pred_household_target", "household_id", "target_date"),)
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), nullable=False)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    horizon: Mapped[str] = mapped_column(String(16), default="daily", nullable=False)
    target_date: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    predicted_kwh: Mapped[float] = mapped_column(Float, nullable=False)
    lower_kwh: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    upper_kwh: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    predicted_cost: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    mae: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    rmse: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    mape: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    model_version: Mapped[str] = mapped_column(String(32), default="xgboost-v1", nullable=False)
    method: Mapped[str] = mapped_column(String(40), default="xgboost", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class ModelVersion(Base):
    __tablename__ = "model_versions"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[str] = mapped_column(String(32), nullable=False)
    model_type: Mapped[str] = mapped_column(String(64), nullable=False)
    trained_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    rows: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    training_source: Mapped[str] = mapped_column(String(64), default="historical", nullable=False)
    metrics_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    params_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    artifact_path: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Recommendation(Base):
    __tablename__ = "recommendations"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), index=True, nullable=False)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    resident_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("residents.id", ondelete="SET NULL"), nullable=True)
    category: Mapped[str] = mapped_column(String(48), default="general", nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="", nullable=False)
    estimated_saving_kwh: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    estimated_saving_cost: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    priority: Mapped[str] = mapped_column(String(16), default="medium", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="active", nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notif_household_ts", "household_id", "created_at"),)
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    household_id: Mapped[int] = mapped_column(PK, ForeignKey("households.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    room_id: Mapped[Optional[int]] = mapped_column(PK, ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    alert_type: Mapped[str] = mapped_column(String(40), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="info", nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    suggested_action: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    read_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    email_status: Mapped[str] = mapped_column(String(16), default="skipped", nullable=False)
    email_error: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class OTPVerification(Base):
    __tablename__ = "otp_verifications"
    __table_args__ = (Index("ix_otp_email_purpose", "email", "purpose"),)
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    user_id: Mapped[int] = mapped_column(PK, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    code_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_attempts: Mapped[int] = mapped_column(Integer, default=5, nullable=False)
    consumed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    invalidated_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    delivery_status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    delivery_error: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    request_ip: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, index=True, nullable=False, default=utcnow)


class UserSession(Base):
    __tablename__ = "user_sessions"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    user_id: Mapped[int] = mapped_column(PK, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    refresh_token_hash: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    user_agent: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    ip: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    actor_email: Mapped[str] = mapped_column(String(255), default="system", nullable=False)
    actor_user_id: Mapped[Optional[int]] = mapped_column(PK, nullable=True)
    actor_role: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False)
    entity: Mapped[str] = mapped_column(String(48), default="", nullable=False)
    entity_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    detail: Mapped[str] = mapped_column(Text, default="", nullable=False)
    ip: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, index=True, default=utcnow, nullable=False)


class SystemSetting(Base):
    __tablename__ = "system_settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value_json: Mapped[Any] = mapped_column(JSON, nullable=True)
    updated_by: Mapped[str] = mapped_column(String(255), default="system", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow, nullable=False)


class ContactMessage(Base):
    __tablename__ = "contact_messages"
    id: Mapped[int] = mapped_column(PK, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    subject: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, nullable=False)
