-- Optional time-series tuning for large deployments (PostgreSQL 14+).
-- Run AFTER database/migrations/001_init.sql when energy_readings grows large.
-- These statements are optional; the application works without them.

-- 1) BRIN index: tiny index for append-only, time-ordered rows.
--    Helps range scans such as "last 30 days for household X" combined with
--    the existing btree indexes on (household_id, ts) and (room_id, ts).
CREATE INDEX IF NOT EXISTS ix_energy_readings_ts_brin
    ON energy_readings USING brin (ts) WITH (pages_per_range = 32);

-- 2) Covering index for per-room dashboards that aggregate energy_kwh by time.
CREATE INDEX IF NOT EXISTS ix_energy_readings_room_ts_energy
    ON energy_readings (room_id, ts) INCLUDE (energy_kwh, power_w);

-- 3) BRIN indexes for other high-volume append-only tables.
CREATE INDEX IF NOT EXISTS ix_occupancy_events_ts_brin ON occupancy_events USING brin (ts);
CREATE INDEX IF NOT EXISTS ix_ble_events_ts_brin ON ble_detection_events USING brin (ts);
CREATE INDEX IF NOT EXISTS ix_audit_logs_ts_brin ON audit_logs USING brin (created_at);

-- 4) TimescaleDB (only if the extension is available on your managed Postgres,
--    e.g. Timescale Cloud). Do NOT run on plain Render PostgreSQL without the
--    extension installed.
-- CREATE EXTENSION IF NOT EXISTS timescaledb;
-- SELECT create_hypertable('energy_readings', 'ts', migrate_data => true, chunk_time_interval => INTERVAL '7 days');
-- SELECT create_hypertable('occupancy_events', 'ts', migrate_data => true, chunk_time_interval => INTERVAL '30 days');
-- SELECT create_hypertable('ble_detection_events', 'ts', migrate_data => true, chunk_time_interval => INTERVAL '30 days');
-- Optional retention policy (keep raw 1-minute readings for 2 years):
-- SELECT add_retention_policy('energy_readings', INTERVAL '730 days');

-- 5) Useful operational queries for the host:
--    Readings per day for one household:
--      SELECT date_trunc('day', ts) AS day, SUM(energy_kwh)
--      FROM energy_readings WHERE household_id = 1 AND room_id IS NOT NULL
--      GROUP BY 1 ORDER BY 1 DESC LIMIT 30;
--    Database size:
--      SELECT pg_size_pretty(pg_total_relation_size('energy_readings'));
ANALYZE;
