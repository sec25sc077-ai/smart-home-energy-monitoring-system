export type Tone = "ok" | "warn" | "crit" | "info" | "muted" | "cyan";

export interface ResidentPerson {
  resident_id: number;
  full_name: string;
  wearable_id: string;
  rssi: number;
  last_detected_at: string;
}

export interface RoomSensor {
  sensor_id: string;
  sensor_type: string;
  status: string;
  last_reading_at: string | null;
}

export interface RoomCard {
  id: number;
  name: string;
  room_type: string;
  occupancy_status: "occupied" | "uncertain" | "unoccupied" | "unknown" | string;
  occupancy_changed_at: string | null;
  last_motion_at: string | null;
  current_power_w: number | null;
  voltage: number | null;
  current_a: number | null;
  today_kwh: number;
  month_kwh: number;
  resident_count: number;
  residents: ResidentPerson[];
  sensors: RoomSensor[];
  device_status: string;
  device_id: string | null;
  last_reading_at: string | null;
  wastage_status: "normal" | "unusual" | "wastage" | "offline" | string;
  wastage_event_id: number | null;
  wastage_reason: string | null;
  threshold_w: number;
  is_demo: boolean;
}

export interface ForecastPoint {
  date: string;
  predicted_kwh: number;
  lower_kwh: number | null;
  upper_kwh: number | null;
  predicted_cost: number;
}

export interface ForecastHorizon {
  horizon: string;
  target_date: string;
  predicted_kwh: number;
  lower_kwh: number | null;
  upper_kwh: number | null;
  predicted_cost: number;
  mae: number | null;
  rmse: number | null;
  mape_pct: number | null;
  model_version: string;
  method: string;
  created_at: string;
}

export interface ForecastPayload {
  daily: ForecastHorizon | null;
  monthly: ForecastHorizon | null;
  next_7_days?: ForecastPoint[];
  disclosure: string;
}

export interface DailyPoint {
  date: string;
  kwh: number;
  cost?: number;
  main_kwh?: number | null;
}

export interface WastageEventRow {
  id: number;
  household_id: number;
  household_name?: string | null;
  room_id: number;
  room_name: string;
  detected_at: string;
  power_w: number;
  duration_seconds: number;
  occupancy_status: string;
  detection_reason: string;
  trigger: string;
  severity: string;
  status: string;
  recommended_action: string;
  estimated_wasted_kwh: number;
  estimated_cost: number;
  anomaly_score: number | null;
  is_demo: boolean;
  resolved_at: string | null;
  resolved_by: string | null;
}

export interface NotificationRow {
  id: number;
  household_id: number;
  room_id: number | null;
  room_name?: string | null;
  household_name?: string | null;
  alert_type: string;
  severity: string;
  title: string;
  message: string;
  suggested_action: string;
  is_read: boolean;
  read_at?: string | null;
  email_status: string;
  email_error?: string | null;
  is_demo: boolean;
  created_at: string;
}

export interface RecommendationRow {
  id: number;
  room_id: number | null;
  room_name: string | null;
  category: string;
  title: string;
  description: string;
  reason: string;
  estimated_saving_kwh: number;
  estimated_saving_cost: number;
  priority: string;
  status: string;
  is_demo: boolean;
  generated_at: string;
  savings_note?: string;
}

export interface ResidentInfo {
  id: number;
  full_name: string;
  email?: string;
  wearable_id: string | null;
  wearable_status?: string;
  last_detected_at: string | null;
  current_room_id?: number | null;
  current_room_name: string | null;
  current_room_rssi?: number | null;
  presence_note?: string;
}

export interface HouseholdRow {
  id: number;
  name: string;
  address: string;
  is_active: boolean;
  is_demo: boolean;
  simulation_status: string;
  created_at: string;
  last_sync_at: string | null;
  residents: number;
  rooms: number;
  devices_total: number;
  devices_online: number;
  current_power_w: number;
  today_kwh: number;
  today_cost: number;
  month_kwh: number;
  month_cost: number;
  open_wastage: number;
  unread_alerts: number;
  tariff_rate: number;
  monthly_budget: number;
  currency: string;
}

export interface DeviceRow {
  id: number;
  household_id: number;
  household_name?: string;
  room_id: number | null;
  room_name?: string | null;
  device_id: string;
  name: string;
  device_type: string;
  firmware_version: string;
  ip_address: string | null;
  status: string;
  last_seen_at: string | null;
  last_sync_at: string | null;
  is_active: boolean;
  created_at: string;
  sensors?: RoomSensor[];
  config?: Record<string, unknown>;
}
