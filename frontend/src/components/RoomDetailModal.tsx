import { Activity, BatteryCharging, Clock, Users, Wifi, WifiOff, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useFetch } from "../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtPower, fmtTime, occupancyTone, titleCase, wastageTone } from "../lib/format";
import type { RoomCard, RoomSensor, WastageEventRow } from "../lib/types";
import { EnergyAreaChart } from "./Charts";
import DateFilter, { rangeParams, type RangeState } from "./DateFilter";
import { Alert, Badge, DemoBadge, ErrorState, KeyValue, LoadingState, Modal, Spinner } from "./ui";

interface RoomDetail {
  room: RoomCard;
  range: { label: string; date_from: string; date_to: string };
  currency: string;
  tariff_rate: number;
  series: { date: string; kwh: number; cost: number }[];
  occupancy_events: { id: number; state: string; ts: string; sensor_id: string; source: string; is_demo: boolean }[];
  ble_events: { id: number; wearable_id: string; resident_name: string | null; identified: boolean; rssi: number; ts: string; is_demo: boolean }[];
  identified_residents: { resident_id: number; full_name: string; wearable_id: string; rssi: number; last_detected_at: string }[];
  wastage_events: (WastageEventRow & { anomaly_score: number | null })[];
  sensors: (RoomSensor & { is_active: boolean })[];
}

export default function RoomDetailModal({ roomId, onClose }: { roomId: number | null; onClose: () => void }) {
  const [range, setRange] = useState<RangeState>({ range: "7d" });
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<RoomDetail>(roomId ? `/rooms/${roomId}` : null, params, [roomId]);

  return (
    <Modal open={roomId !== null} onClose={onClose} wide title={data ? `${data.room.name} — Room Monitoring` : "Room Monitoring"}>
      {loading && !data ? (
        <LoadingState label="Loading room data…" rows={3} />
      ) : error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : data ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <DateFilter value={range} onChange={setRange} />
            {loading && <Spinner />}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={occupancyTone(data.room.occupancy_status)} icon={Users}>{titleCase(data.room.occupancy_status)}</Badge>
            <Badge tone={wastageTone(data.room.wastage_status)} icon={Activity}>Status: {titleCase(data.room.wastage_status)}</Badge>
            <Badge tone={data.room.device_status === "online" ? "ok" : "muted"} icon={data.room.device_status === "online" ? Wifi : WifiOff}>
              {data.room.device_status === "online" ? "Sensor online" : data.room.device_status === "missing" ? "No node" : "Sensor offline"}
            </Badge>
            {data.room.is_demo && <DemoBadge />}
          </div>

          {data.room.wastage_status === "wastage" && data.room.wastage_reason && (
            <Alert tone="crit" title="Potential wastage detected">{data.room.wastage_reason}</Alert>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-ice/10 bg-void/50 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted">Live power</p>
              <p className="mt-1 font-display text-xl font-semibold text-paper">{data.room.current_power_w === null ? "No data" : fmtPower(data.room.current_power_w)}</p>
              <p className="mt-0.5 text-[11px] text-muted">{data.room.voltage ? `${data.room.voltage} V · ${data.room.current_a ?? 0} A` : "Awaiting reading"}</p>
            </div>
            <div className="rounded-xl border border-ice/10 bg-void/50 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted">Today</p>
              <p className="mt-1 font-display text-xl font-semibold text-paper">{fmtKwh(data.room.today_kwh)}</p>
              <p className="mt-0.5 text-[11px] text-muted">This month: {fmtKwh(data.room.month_kwh)}</p>
            </div>
            <div className="rounded-xl border border-ice/10 bg-void/50 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted">Period ({data.range.label})</p>
              <p className="mt-1 font-display text-xl font-semibold text-paper">{fmtKwh(data.series.reduce((s, p) => s + p.kwh, 0))}</p>
              <p className="mt-0.5 text-[11px] text-muted">Wastage threshold: {fmtPower(data.room.threshold_w)}</p>
            </div>
            <div className="rounded-xl border border-ice/10 bg-void/50 p-3">
              <p className="text-[10px] uppercase tracking-wider text-muted">Identified residents</p>
              <p className="mt-1 font-display text-xl font-semibold text-paper">{data.room.resident_count}</p>
              <p className="mt-0.5 text-[11px] text-muted">via BLE bands</p>
            </div>
          </div>

          <div>
            <h4 className="mb-2 text-sm font-semibold text-paper">Energy consumption — {data.range.label.toLowerCase()}</h4>
            {data.series.length ? (
              <EnergyAreaChart data={data.series} xKey="date" yKey="kwh" height={210} unit="kWh" name="Room energy" />
            ) : (
              <p className="rounded-xl border border-dashed border-ice/15 px-4 py-6 text-center text-sm text-muted">No readings in this period.</p>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
              <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-paper"><Users size={15} className="text-cyan" /> Occupancy & identification</h4>
              <KeyValue label="Occupancy status"><Badge tone={occupancyTone(data.room.occupancy_status)}>{titleCase(data.room.occupancy_status)}</Badge></KeyValue>
              <KeyValue label="Last PIR motion">{fmtDateTime(data.room.last_motion_at)}</KeyValue>
              <KeyValue label="State changed">{fmtDateTime(data.room.occupancy_changed_at)}</KeyValue>
              {data.identified_residents.length === 0 ? (
                <p className="mt-2 rounded-lg border border-dashed border-ice/15 px-3 py-3 text-xs leading-relaxed text-muted">
                  No wearable is currently identified in this room. When BLE signal is unavailable, residents stay unidentified rather than guessed.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {data.identified_residents.map((person) => (
                    <div key={person.resident_id} className="flex items-center justify-between gap-2 rounded-lg border border-cyan/15 bg-cyan/[0.04] px-3 py-2 text-xs">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-paper">{person.full_name}</span>
                        <span className="inline-flex items-center gap-1 text-muted"><BatteryCharging size={11} /> {person.wearable_id}</span>
                      </span>
                      <span className="text-right font-mono text-[11px] text-ice">{person.rssi} dBm<br /><span className="text-muted">{fmtTime(person.last_detected_at)}</span></span>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[11px] leading-relaxed text-muted">BLE RSSI indicates an approximate room — not an exact position. PIR motion extends occupancy for the configured timeout.</p>
            </div>

            <div className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
              <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-paper"><Clock size={15} className="text-cyan" /> Latest BLE & PIR events</h4>
              {data.ble_events.length === 0 && data.occupancy_events.length === 0 ? (
                <p className="text-xs text-muted">No occupancy or BLE events recorded for this room yet.</p>
              ) : (
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  {data.ble_events.slice(0, 8).map((ev) => (
                    <div key={`ble-${ev.id}`} className="flex items-center justify-between gap-2 rounded-lg bg-panel/50 px-2.5 py-1.5">
                      <span className="truncate text-paper">{ev.identified ? ev.resident_name || "Identified resident" : "Unidentified wearable"} <span className="font-mono text-[10px] text-muted">{ev.wearable_id}</span></span>
                      <span className="shrink-0 font-mono text-[10px] text-muted">{ev.rssi} dBm · {fmtTime(ev.ts)}</span>
                    </div>
                  ))}
                  {data.occupancy_events.slice(0, 8).map((ev) => (
                    <div key={`occ-${ev.id}`} className="flex items-center justify-between gap-2 rounded-lg bg-panel/50 px-2.5 py-1.5">
                      <span className="truncate text-paper">PIR: {titleCase(ev.state)}</span>
                      <span className="shrink-0 font-mono text-[10px] text-muted">{fmtTime(ev.ts)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
            <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold text-paper"><Zap size={15} className="text-cyan" /> Connected sensors</h4>
            {data.sensors.length === 0 ? (
              <p className="text-xs text-muted">No sensors are associated with this room.</p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {data.sensors.map((s) => (
                  <div key={s.sensor_id} className="flex items-center justify-between gap-2 rounded-lg border border-ice/10 bg-panel/40 px-3 py-2 text-xs">
                    <span><span className="block font-medium text-paper">{titleCase(s.sensor_type)}</span><span className="font-mono text-[10px] text-muted">{s.sensor_id}</span></span>
                    <span className="text-right">
                      <Badge tone={s.status === "online" ? "ok" : s.status === "error" ? "crit" : "muted"}>{titleCase(s.status)}</Badge>
                      <span className="mt-1 block text-[10px] text-muted">{s.last_reading_at ? fmtTime(s.last_reading_at) : "no data"}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {data.wastage_events.length > 0 && (
            <div className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
              <h4 className="mb-2 text-sm font-semibold text-paper">Recent wastage events in this room</h4>
              <div className="space-y-2">
                {data.wastage_events.slice(0, 5).map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-ice/10 bg-panel/40 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2">
                        <Badge tone={ev.severity === "critical" || ev.severity === "high" ? "crit" : ev.severity === "medium" ? "warn" : "info"}>{titleCase(ev.severity)}</Badge>
                        <Badge tone={ev.status === "open" ? "crit" : "muted"}>{titleCase(ev.status)}</Badge>
                        {ev.is_demo && <DemoBadge />}
                      </span>
                      <span className="font-mono text-[10px] text-muted">{fmtDateTime(ev.detected_at)}</span>
                    </div>
                    <p className="mt-1.5 text-paper/90">{ev.detection_reason}</p>
                    <p className="mt-1 text-muted">Action: {ev.recommended_action} · {fmtPower(ev.power_w)} · est. {fmtKwh(ev.estimated_wasted_kwh)} (INR {Number(ev.estimated_cost).toFixed(2)})</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <Link to={`/app/rooms/${data.room.id}`} onClick={onClose} className="btn-secondary btn-sm">Open full room page</Link>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
