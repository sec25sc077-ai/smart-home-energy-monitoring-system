"""SQLAlchemy engine/session wiring with SQLite fallback support."""
from __future__ import annotations

import logging

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings

logger = logging.getLogger("trustnet.db")


class Base(DeclarativeBase):
    pass


connect_args = {"check_same_thread": False} if settings.is_sqlite else {}
engine = create_engine(
    settings.database_url,
    connect_args=connect_args,
    pool_pre_ping=True,
    future=True,
)

if settings.is_sqlite:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _record):  # pragma: no cover - driver hook
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


def get_db():
    """FastAPI dependency yielding a scoped session."""
    db: Session = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _ensure_user_columns() -> None:
    """Additive migration for databases created before MFA / verification."""
    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("users")}
    boolean_default = "0" if settings.is_sqlite else "false"
    additions = {
        "email_verified_at": "TIMESTAMP",
        "mfa_secret": "VARCHAR(64)",
        "mfa_enabled": f"BOOLEAN NOT NULL DEFAULT {boolean_default}",
        "mfa_last_step": "INTEGER",
    }
    missing = [name for name in additions if name not in existing]
    if not missing:
        return
    with engine.begin() as conn:
        for name in missing:
            conn.execute(text(f"ALTER TABLE users ADD COLUMN {name} {additions[name]}"))
        if "email_verified_at" in missing:
            # Accounts that predate verification were provisioned out of band.
            conn.execute(
                text(
                    "UPDATE users SET email_verified_at = CURRENT_TIMESTAMP "
                    "WHERE email_verified_at IS NULL"
                )
            )
    logger.info("Migrated users table: added %s", ", ".join(missing))


def init_db() -> None:
    """Create tables if missing and verify connectivity."""
    from app import models  # noqa: F401  (registers ORM metadata)

    Base.metadata.create_all(bind=engine)
    _ensure_user_columns()
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    logger.info(
        "Database ready (%s)",
        "sqlite" if settings.is_sqlite else "postgresql",
    )
