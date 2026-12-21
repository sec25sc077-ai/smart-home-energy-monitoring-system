-- WattWise Smart Home Energy Monitoring & Intelligent Wastage Detection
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

CREATE TABLE audit_logs (
	id BIGSERIAL NOT NULL, 
	actor_email VARCHAR(255) NOT NULL, 
	actor_user_id BIGINT, 
	actor_role VARCHAR(32) NOT NULL, 
	action VARCHAR(80) NOT NULL, 
	entity VARCHAR(48) NOT NULL, 
	entity_id VARCHAR(64) NOT NULL, 
	detail TEXT NOT NULL, 
	ip VARCHAR(64) NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE INDEX ix_audit_logs_created_at ON audit_logs (created_at);

CREATE TABLE contact_messages (
	id BIGSERIAL NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	subject VARCHAR(160) NOT NULL, 
	message TEXT NOT NULL, 
	is_read BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE households (
	id BIGSERIAL NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	address VARCHAR(255) NOT NULL, 
	created_by_user_id BIGINT, 
	is_active BOOLEAN NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	simulation_status VARCHAR(16) NOT NULL, 
	simulation_tick INTEGER NOT NULL, 
	simulation_last_tick_at TIMESTAMP WITHOUT TIME ZONE, 
	last_sync_at TIMESTAMP WITHOUT TIME ZONE, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE model_versions (
	id BIGSERIAL NOT NULL, 
	name VARCHAR(64) NOT NULL, 
	version VARCHAR(32) NOT NULL, 
	model_type VARCHAR(64) NOT NULL, 
	trained_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	rows INTEGER NOT NULL, 
	training_source VARCHAR(64) NOT NULL, 
	metrics_json JSON NOT NULL, 
	params_json JSON NOT NULL, 
	artifact_path VARCHAR(255) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE roles (
	id SERIAL NOT NULL, 
	name VARCHAR(32) NOT NULL, 
	description VARCHAR(160) NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (name)
);

CREATE TABLE system_settings (
	key VARCHAR(80) NOT NULL, 
	value_json JSON, 
	updated_by VARCHAR(255) NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (key)
);

CREATE TABLE household_settings (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	tariff_rate FLOAT NOT NULL, 
	currency VARCHAR(8) NOT NULL, 
	monthly_budget FLOAT NOT NULL, 
	wastage_power_threshold_w FLOAT NOT NULL, 
	wastage_duration_seconds INTEGER NOT NULL, 
	occupancy_timeout_seconds INTEGER NOT NULL, 
	ble_presence_ttl_seconds INTEGER NOT NULL, 
	baseline_exempt_w FLOAT NOT NULL, 
	night_start_hour INTEGER NOT NULL, 
	night_end_hour INTEGER NOT NULL, 
	high_power_threshold_w FLOAT NOT NULL, 
	notify_in_app BOOLEAN NOT NULL, 
	notify_email BOOLEAN NOT NULL, 
	privacy_share_analytics BOOLEAN NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (household_id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE
);

CREATE TABLE rooms (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	name VARCHAR(80) NOT NULL, 
	room_type VARCHAR(40) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	occupancy_status VARCHAR(16) NOT NULL, 
	last_motion_at TIMESTAMP WITHOUT TIME ZONE, 
	occupancy_changed_at TIMESTAMP WITHOUT TIME ZONE, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_room_household_name UNIQUE (household_id, name), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE
);

CREATE INDEX ix_rooms_household_id ON rooms (household_id);

CREATE TABLE users (
	id BIGSERIAL NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	password_hash VARCHAR(255) NOT NULL, 
	full_name VARCHAR(120) NOT NULL, 
	mobile VARCHAR(24) NOT NULL, 
	role_id INTEGER NOT NULL, 
	household_id BIGINT, 
	is_active BOOLEAN NOT NULL, 
	email_verified_at TIMESTAMP WITHOUT TIME ZONE, 
	failed_login_attempts INTEGER NOT NULL, 
	locked_until TIMESTAMP WITHOUT TIME ZONE, 
	last_login_at TIMESTAMP WITHOUT TIME ZONE, 
	notify_email BOOLEAN NOT NULL, 
	notify_in_app BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(role_id) REFERENCES roles (id), 
	FOREIGN KEY(household_id) REFERENCES households (id)
);

CREATE UNIQUE INDEX ix_users_email ON users (email);

CREATE INDEX ix_users_household_id ON users (household_id);

CREATE TABLE energy_predictions (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT, 
	horizon VARCHAR(16) NOT NULL, 
	target_date TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	predicted_kwh FLOAT NOT NULL, 
	lower_kwh FLOAT, 
	upper_kwh FLOAT, 
	predicted_cost FLOAT NOT NULL, 
	mae FLOAT, 
	rmse FLOAT, 
	mape FLOAT, 
	model_version VARCHAR(32) NOT NULL, 
	method VARCHAR(40) NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL
);

CREATE INDEX ix_pred_household_target ON energy_predictions (household_id, target_date);

CREATE TABLE esp32_devices (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT, 
	device_id VARCHAR(64) NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	device_type VARCHAR(32) NOT NULL, 
	firmware_version VARCHAR(32) NOT NULL, 
	ip_address VARCHAR(64), 
	status VARCHAR(16) NOT NULL, 
	last_seen_at TIMESTAMP WITHOUT TIME ZONE, 
	last_sync_at TIMESTAMP WITHOUT TIME ZONE, 
	is_active BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX ix_esp32_devices_device_id ON esp32_devices (device_id);

CREATE INDEX ix_esp32_devices_household_id ON esp32_devices (household_id);

CREATE INDEX ix_esp32_devices_room_id ON esp32_devices (room_id);

CREATE TABLE notifications (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	user_id BIGINT, 
	room_id BIGINT, 
	alert_type VARCHAR(40) NOT NULL, 
	severity VARCHAR(16) NOT NULL, 
	title VARCHAR(160) NOT NULL, 
	message TEXT NOT NULL, 
	suggested_action TEXT NOT NULL, 
	is_read BOOLEAN NOT NULL, 
	read_at TIMESTAMP WITHOUT TIME ZONE, 
	email_status VARCHAR(16) NOT NULL, 
	email_error VARCHAR(255), 
	is_demo BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL
);

CREATE INDEX ix_notif_household_ts ON notifications (household_id, created_at);

CREATE INDEX ix_notifications_user_id ON notifications (user_id);

CREATE TABLE occupancy_events (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT NOT NULL, 
	device_id VARCHAR(64) NOT NULL, 
	sensor_id VARCHAR(64) NOT NULL, 
	state VARCHAR(16) NOT NULL, 
	ts TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	source VARCHAR(16) NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE CASCADE
);

CREATE INDEX ix_occupancy_events_household_id ON occupancy_events (household_id);

CREATE INDEX ix_occupancy_events_ts ON occupancy_events (ts);

CREATE INDEX ix_occupancy_room_ts ON occupancy_events (room_id, ts);

CREATE TABLE otp_verifications (
	id BIGSERIAL NOT NULL, 
	user_id BIGINT NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	purpose VARCHAR(32) NOT NULL, 
	code_hash VARCHAR(128) NOT NULL, 
	expires_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	attempts INTEGER NOT NULL, 
	max_attempts INTEGER NOT NULL, 
	consumed_at TIMESTAMP WITHOUT TIME ZONE, 
	invalidated_at TIMESTAMP WITHOUT TIME ZONE, 
	delivery_status VARCHAR(16) NOT NULL, 
	delivery_error VARCHAR(255), 
	request_ip VARCHAR(64), 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_otp_email_purpose ON otp_verifications (email, purpose);

CREATE INDEX ix_otp_verifications_created_at ON otp_verifications (created_at);

CREATE INDEX ix_otp_verifications_user_id ON otp_verifications (user_id);

CREATE TABLE residents (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	user_id BIGINT, 
	full_name VARCHAR(120) NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	mobile VARCHAR(24) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	UNIQUE (user_id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_residents_household_id ON residents (household_id);

CREATE TABLE user_sessions (
	id BIGSERIAL NOT NULL, 
	user_id BIGINT NOT NULL, 
	refresh_token_hash VARCHAR(128) NOT NULL, 
	user_agent VARCHAR(255) NOT NULL, 
	ip VARCHAR(64) NOT NULL, 
	expires_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	revoked_at TIMESTAMP WITHOUT TIME ZONE, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX ix_user_sessions_refresh_token_hash ON user_sessions (refresh_token_hash);

CREATE INDEX ix_user_sessions_user_id ON user_sessions (user_id);

CREATE TABLE wastage_events (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT NOT NULL, 
	detected_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	power_w FLOAT NOT NULL, 
	duration_seconds INTEGER NOT NULL, 
	occupancy_status VARCHAR(16) NOT NULL, 
	detection_reason TEXT NOT NULL, 
	trigger VARCHAR(16) NOT NULL, 
	severity VARCHAR(16) NOT NULL, 
	recommended_action TEXT NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	estimated_wasted_kwh FLOAT NOT NULL, 
	estimated_cost FLOAT NOT NULL, 
	anomaly_score FLOAT, 
	is_demo BOOLEAN NOT NULL, 
	resolved_at TIMESTAMP WITHOUT TIME ZONE, 
	resolved_by VARCHAR(255), 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE CASCADE
);

CREATE INDEX ix_wastage_household_ts ON wastage_events (household_id, detected_at);

CREATE TABLE ble_detection_events (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT NOT NULL, 
	wearable_id VARCHAR(64) NOT NULL, 
	resident_id BIGINT, 
	receiver_device_id VARCHAR(64) NOT NULL, 
	rssi INTEGER NOT NULL, 
	ts TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	source VARCHAR(16) NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE CASCADE, 
	FOREIGN KEY(resident_id) REFERENCES residents (id) ON DELETE SET NULL
);

CREATE INDEX ix_ble_detection_events_ts ON ble_detection_events (ts);

CREATE INDEX ix_ble_resident_ts ON ble_detection_events (resident_id, ts);

CREATE INDEX ix_ble_room_ts ON ble_detection_events (room_id, ts);

CREATE TABLE device_configurations (
	id BIGSERIAL NOT NULL, 
	esp32_device_id BIGINT NOT NULL, 
	config_json JSON NOT NULL, 
	updated_by VARCHAR(255), 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (esp32_device_id), 
	FOREIGN KEY(esp32_device_id) REFERENCES esp32_devices (id) ON DELETE CASCADE
);

CREATE TABLE energy_sensors (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT, 
	esp32_device_id BIGINT NOT NULL, 
	sensor_id VARCHAR(64) NOT NULL, 
	sensor_type VARCHAR(32) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	last_reading_at TIMESTAMP WITHOUT TIME ZONE, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL, 
	FOREIGN KEY(esp32_device_id) REFERENCES esp32_devices (id) ON DELETE CASCADE
);

CREATE INDEX ix_energy_sensors_household_id ON energy_sensors (household_id);

CREATE INDEX ix_energy_sensors_room_id ON energy_sensors (room_id);

CREATE UNIQUE INDEX ix_energy_sensors_sensor_id ON energy_sensors (sensor_id);

CREATE TABLE recommendations (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT, 
	resident_id BIGINT, 
	category VARCHAR(48) NOT NULL, 
	title VARCHAR(160) NOT NULL, 
	description TEXT NOT NULL, 
	reason TEXT NOT NULL, 
	estimated_saving_kwh FLOAT NOT NULL, 
	estimated_saving_cost FLOAT NOT NULL, 
	priority VARCHAR(16) NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	generated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL, 
	FOREIGN KEY(resident_id) REFERENCES residents (id) ON DELETE SET NULL
);

CREATE INDEX ix_recommendations_household_id ON recommendations (household_id);

CREATE TABLE wearables (
	id BIGSERIAL NOT NULL, 
	resident_id BIGINT NOT NULL, 
	household_id BIGINT NOT NULL, 
	wearable_id VARCHAR(64) NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	battery_pct INTEGER NOT NULL, 
	last_detected_at TIMESTAMP WITHOUT TIME ZONE, 
	last_room_id BIGINT, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (resident_id), 
	FOREIGN KEY(resident_id) REFERENCES residents (id) ON DELETE CASCADE, 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(last_room_id) REFERENCES rooms (id) ON DELETE SET NULL
);

CREATE INDEX ix_wearables_household_id ON wearables (household_id);

CREATE UNIQUE INDEX ix_wearables_wearable_id ON wearables (wearable_id);

CREATE TABLE energy_readings (
	id BIGSERIAL NOT NULL, 
	household_id BIGINT NOT NULL, 
	room_id BIGINT, 
	device_ref BIGINT, 
	sensor_ref BIGINT, 
	device_id VARCHAR(64) NOT NULL, 
	sensor_id VARCHAR(64) NOT NULL, 
	ts TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	voltage FLOAT NOT NULL, 
	current_a FLOAT NOT NULL, 
	power_w FLOAT NOT NULL, 
	energy_kwh FLOAT NOT NULL, 
	total_kwh FLOAT, 
	frequency FLOAT, 
	power_factor FLOAT, 
	source VARCHAR(16) NOT NULL, 
	is_demo BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL, 
	FOREIGN KEY(device_ref) REFERENCES esp32_devices (id) ON DELETE SET NULL, 
	FOREIGN KEY(sensor_ref) REFERENCES energy_sensors (id) ON DELETE SET NULL
);

CREATE INDEX ix_energy_readings_ts ON energy_readings (ts);

CREATE INDEX ix_readings_device_ts ON energy_readings (device_id, ts);

CREATE INDEX ix_readings_household_ts ON energy_readings (household_id, ts);

CREATE INDEX ix_readings_room_ts ON energy_readings (room_id, ts);

CREATE TABLE energy_attributions (
	id BIGSERIAL NOT NULL, 
	reading_id BIGINT NOT NULL, 
	household_id BIGINT NOT NULL, 
	resident_id BIGINT NOT NULL, 
	room_id BIGINT, 
	ts TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	energy_kwh FLOAT NOT NULL, 
	share_ratio FLOAT NOT NULL, 
	attribution_type VARCHAR(16) NOT NULL, 
	created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(reading_id) REFERENCES energy_readings (id) ON DELETE CASCADE, 
	FOREIGN KEY(household_id) REFERENCES households (id) ON DELETE CASCADE, 
	FOREIGN KEY(resident_id) REFERENCES residents (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL
);

CREATE INDEX ix_attr_reading ON energy_attributions (reading_id);

CREATE INDEX ix_attr_resident_ts ON energy_attributions (resident_id, ts);
