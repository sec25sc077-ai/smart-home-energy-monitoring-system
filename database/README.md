# Database

The backend uses SQLAlchemy 2 ORM models (`backend/app/models/models.py`) with
PostgreSQL in production and SQLite as a local fallback (`DATABASE_URL` empty).

## Files

| File | Purpose |
|---|---|
| `schema.sql` | Full PostgreSQL DDL snapshot generated from the ORM models (24 tables, indexes, foreign keys). |
| `migrations/001_init.sql` | Initial migration (same DDL) for manual provisioning. |
| `timeseries_notes.sql` | Optional BRIN / covering indexes and TimescaleDB hypertable notes for large time-series volumes. |

Regenerate the DDL after changing models:

```bash
.venv/Scripts/python backend/scripts/generate_schema_sql.py   # Windows
.venv/bin/python backend/scripts/generate_schema_sql.py       # Linux/macOS
```

## Provisioning

Automatic (default): the backend runs `Base.metadata.create_all` on startup and
creates any missing tables in an empty database. This is what Render uses with a
fresh managed PostgreSQL instance.

Manual:

```bash
createdb smart_home_energy
psql "$DATABASE_URL" -f database/migrations/001_init.sql
# optional for large deployments
psql "$DATABASE_URL" -f database/timeseries_notes.sql
```

`DATABASE_URL` accepts `postgres://`, `postgresql://` or `postgresql+psycopg://`
(the backend rewrites the first two to the psycopg v3 driver).

## Tables

Core required tables: `users`, `roles`, `households`, `residents`, `rooms`,
`wearables`, `esp32_devices`, `device_configurations`, `energy_sensors`,
`energy_readings`, `occupancy_events`, `ble_detection_events`,
`wastage_events`, `energy_predictions`, `recommendations`, `notifications`,
`otp_verifications`, `user_sessions`, `audit_logs`, `household_settings`.

Additional prototype tables: `energy_attributions` (per-resident energy shares
with `individual` / `shared` type), `model_versions` (ML training history),
`system_settings` (host-configurable defaults), `contact_messages` (landing page
contact form).

## Time-series design

- `energy_readings` is append-only; historical rows are never overwritten.
- Each row carries `household_id`, `room_id` (NULL = main EB meter), `device_id`,
  `sensor_id`, `ts`, `voltage`, `current_a`, `power_w`, `energy_kwh`,
  `total_kwh`, `frequency`, `power_factor`, `source` (`simulation` | `hardware`)
  and `is_demo`.
- Indexes cover `(household_id, ts)`, `(room_id, ts)`, `(device_id, ts)` and
  unique de-duplication keys for readings, occupancy events and BLE events.
- `energy_readings.ts` can be converted to a TimescaleDB hypertable where the
  extension is available; `timeseries_notes.sql` lists the optional commands.

## Demo data

When `SEED_DEMO_DATA=true` (default) the backend seeds a "Demo Smart Home"
household (45 days of hourly history, 5 rooms, 2 resident profiles without
accounts) and 30 days of hourly DEMO history for newly registered or
host-created households. Every seeded row has `is_demo=true` and
`source="simulation"`. Set `SEED_DEMO_DATA=false` before first startup for a
clean hardware-only database (existing rows are not deleted).
