"""Generate PostgreSQL DDL for the WattWise database from the SQLAlchemy models.

Usage (from the repository root):
    .venv/Scripts/python backend/scripts/generate_schema_sql.py

Outputs:
    database/schema.sql              -- full schema snapshot (tables, indexes, FKs)
    database/migrations/001_init.sql -- initial migration (same DDL, with a header)

The backend also runs Base.metadata.create_all on startup, so these files are
provided for documentation, review and manual provisioning (psql -f ...).
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from sqlalchemy.dialects import postgresql  # noqa: E402
from sqlalchemy.schema import CreateIndex, CreateTable  # noqa: E402

from app.database.db import Base  # noqa: E402
import app.models.models  # noqa: E402,F401  (registers every table on Base.metadata)

HEADER = """-- WattWise Smart Home Energy Monitoring & Intelligent Wastage Detection
-- PostgreSQL 14+ schema. Generated from backend/app/models/models.py.
--
-- This DDL is a snapshot for reference and manual provisioning:
--   createdb smart_home_energy
--   psql "$DATABASE_URL" -f database/migrations/001_init.sql
-- The FastAPI backend also creates any missing tables on startup.
--
-- Time-series notes:
--   * energy_readings is append-only. For large deployments add a BRIN index on
--     energy_readings (ts) and/or convert it to a TimescaleDB hypertable:
--       SELECT create_hypertable('energy_readings', 'ts', migrate_data => true);
--     See database/timeseries_notes.sql.
--   * All timestamps are stored in UTC without time zone.
"""


def main() -> None:
    dialect = postgresql.dialect()
    blocks: list[str] = []
    for table in Base.metadata.sorted_tables:
        blocks.append(str(CreateTable(table).compile(dialect=dialect)).strip() + ";")
        for index in sorted(table.indexes, key=lambda i: i.name or ""):
            blocks.append(str(CreateIndex(index).compile(dialect=dialect)).strip() + ";")
        for constraint in table.constraints:
            if constraint.__class__.__name__ in {"CheckConstraint", "UniqueConstraint"} and getattr(constraint, "name", None):
                try:
                    blocks.append(str(constraint.compile(dialect=dialect)).strip() + ";")
                except Exception:  # noqa: BLE001 - best-effort for named constraints
                    pass
    ddl = HEADER + "\n" + "\n\n".join(blocks) + "\n"
    out_db = ROOT / "database"
    out_db.mkdir(parents=True, exist_ok=True)
    (out_db / "schema.sql").write_text(ddl, encoding="utf-8")
    mig = out_db / "migrations"
    mig.mkdir(parents=True, exist_ok=True)
    migration = ddl
    (mig / "001_init.sql").write_text(migration, encoding="utf-8")
    print(f"Wrote {out_db / 'schema.sql'} and {mig / '001_init.sql'} ({len(Base.metadata.sorted_tables)} tables)")


if __name__ == "__main__":
    main()
