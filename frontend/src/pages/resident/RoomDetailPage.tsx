import { Activity, ArrowLeft, BatteryCharging, Clock, Users, Wifi, WifiOff, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { EnergyAreaChart } from "../../components/Charts";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import { Alert, Badge, DemoBadge, ErrorState, KeyValue, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtPower, fmtTime, occupancyTone, titleCase, wastageTone } from "../../lib/format";
import type { RoomCard, RoomSensor, WastageEventRow } from "../../lib/types";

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

export default function RoomDetailPage() {
  const { roomId } = useParams();
  const id = Number(roomId);
  const [range, setRange] = useState<RangeState>({ range: "7d" });
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<RoomDetail>(Number.isFinite(id) ? `/rooms/${id}` : null, params, [id, params.range, params.date_from, params.date_to]);
  const debouncedReload = useDebouncedReload(reload, 1500);
  useLiveUpdates((event) => {
    if (["sim_tick", "reading", "occupancy", "ble", "wastage", "simulation", "device_status"].includes(event.type)) debouncedReload();
  });

  if (error && !data) {
    return (
      <div className="space-y-4">
        <Link to="/app/rooms" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ice"><ArrowLeft size={15} /> Back to rooms</Link>
        <ErrorState message={error.status === 404 ? "This room was not found in your household." : error.detail} onRetry={() => void reload()} />
      </div>
    );
  }

  const room = data?.room;
  const currency = data?.currency || "INR";
  const periodKwh = data?.series.reduce((sum, p) => sum + p.kwh, 0) ?? 0;

  return (
    <div className="animate-fadeUp space-y-5">
      <Link to="/app/rooms" className="inline-flex items-center gap-1.5 text-sm text-muted transition hover:text-ice"><ArrowLeft size={15} /> Back to rooms</Link>

      <PageHeader
        title={room ? room.name : "Room details"}
        subtitle={room ? `${titleCase(room.room_type)} · Node ${room.device_id || "not assigned"} · Room-level consumption, occupancy and wastage status.` : "Loading room data…"}
        actions={loading && data ? <Spinner /> : undefined}
      />

      {!data || !room ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-64 w-full" /></div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <DateFilter value={range} onChange={setRange} />
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={occupancyTone(room.occupancy_status)} icon={Users}>{titleCase(room.occupancy_status)}</Badge>
              <Badge tone={wastageTone(room.wastage_status)} icon={Activity}>{titleCase(room.wastage_status)}</Badge>
              <Badge tone={room.device_status === "online" ? "ok" : "muted"} icon={room.device_status === "online" ? Wifi : WifiOff}>{room.device_status === "online" ? "Sensor online" : titleCase(room.device_status)}</Badge>
              {room.is_demo && <DemoBadge />}
            </div>
          </div>

          {room.wastage_status === "wastage" && room.wastage_reason && <Alert tone="crit" title="Potential energy wastage in this room">{room.wastage_reason}</Alert>}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Live power" value={room.current_power_w === null ? "No data" : fmtPower(room.current_power_w)} icon={Zap} tone="cyan" hint={room.voltage ? `${room.voltage} V · ${room.current_a ?? 0} A · threshold ${fmtPower(room.threshold_w)}` : "Waiting for a fresh reading"} />
            <StatCard label="Consumed today" value={fmtKwh(room.today_kwh)} icon={Activity} tone="info" hint={`This month: ${fmtKwh(room.month_kwh)}`} />
            <StatCard label={`Period · ${data.range.label}`} value={fmtKwh(periodKwh)} icon={Activity} tone="ok" hint={`≈ ${fmtMoney(periodKwh * data.tariff_rate, currency)}`} />
            <StatCard label="Identified residents" value={room.resident_count} icon={Users} tone="info" hint={room.last_reading_at ? `Last reading ${fmtTime(room.last_reading_at)}` : "No reading received yet"} />
          </div>

          <SectionCard title={`Consumption graph — ${data.range.label}`} subtitle="Daily energy measured by this room's PZEM sensor. Peaks can come from normal appliance use or from waste." actions={data.range && <DemoBadge />}>
            {data.series.length ? <EnergyAreaChart data={data.series} xKey="date" yKey="kwh" height={270} unit="kWh" name={`${room.name} energy`} /> : <p className="py-8 text-center text-sm text-muted">No readings for this period.</p>}
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Occupancy & BLE identification" subtitle="PIR motion and BLE receivers combine to estimate occupancy. RSSI only gives an approximate room.">
              <KeyValue label="Occupancy status"><Badge tone={occupancyTone(room.occupancy_status)}>{titleCase(room.occupancy_status)}</Badge></KeyValue>
              <KeyValue label="Last PIR motion">{fmtDateTime(room.last_motion_at)}</KeyValue>
              <KeyValue label="State last changed">{fmtDateTime(room.occupancy_changed_at)}</KeyValue>
              <div className="mt-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Identified residents</p>
                {data.identified_residents.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-ice/15 px-3 py-3 text-xs leading-relaxed text-muted">Nobody is currently identified in this room. If a wearable cannot be read, the resident stays unidentified rather than being guessed.</p>
                ) : (
                  <div className="space-y-1.5">
                    {data.identified_residents.map((p) => (
                      <div key={p.resident_id} className="flex items-center justify-between gap-2 rounded-lg border border-cyan/15 bg-cyan/[0.04] px-3 py-2 text-xs">
                        <span><span className="block font-semibold text-paper">{p.full_name}</span><span className="inline-flex items-center gap-1 text-muted"><BatteryCharging size={11} /> {p.wearable_id}</span></span>
                        <span className="font-mono text-[11px] text-ice">{p.rssi} dBm</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Connected sensors" subtitle="Energy, motion and BLE receiver sensors associated with this room.">
              <div className="table-wrap">
                <table className="table-base min-w-[420px]">
                  <thead><tr><th>Sensor</th><th>Type</th><th>Status</th><th>Last reading</th></tr></thead>
                  <tbody>
                    {data.sensors.map((s) => (
                      <tr key={s.sensor_id}>
                        <td className="font-mono text-xs text-paper">{s.sensor_id}</td>
                        <td>{titleCase(s.sensor_type)}</td>
                        <td><Badge tone={s.status === "online" ? "ok" : s.status === "error" ? "crit" : "muted"}>{titleCase(s.status)}</Badge></td>
                        <td className="text-xs text-muted">{s.last_reading_at ? fmtDateTime(s.last_reading_at) : "No data yet"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Recent BLE detections" subtitle="Latest wearable sightings by this room's BLE receiver.">
              {data.ble_events.length === 0 ? <p className="text-sm text-muted">No BLE detections recorded yet.</p> : (
                <div className="table-wrap">
                  <table className="table-base min-w-[420px]">
                    <thead><tr><th>Time</th><th>Wearable</th><th>Resident</th><th className="text-right">RSSI</th></tr></thead>
                    <tbody>
                      {data.ble_events.slice(0, 12).map((ev) => (
                        <tr key={ev.id}>
                          <td className="text-xs text-muted">{fmtDateTime(ev.ts)}</td>
                          <td className="font-mono text-xs">{ev.wearable_id}</td>
                          <td>{ev.identified ? <span className="text-paper">{ev.resident_name || "Identified"}</span> : <span className="text-muted">Unidentified</span>}</td>
                          <td className="text-right font-mono text-xs">{ev.rssi} dBm</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Recent PIR occupancy events" subtitle="Motion, clear and state changes reported by this room's PIR sensor.">
              {data.occupancy_events.length === 0 ? <p className="text-sm text-muted">No occupancy events recorded yet.</p> : (
                <div className="table-wrap">
                  <table className="table-base min-w-[420px]">
                    <thead><tr><th>Time</th><th>State</th><th>Sensor</th><th>Source</th></tr></thead>
                    <tbody>
                      {data.occupancy_events.slice(0, 12).map((ev) => (
                        <tr key={ev.id}>
                          <td className="text-xs text-muted">{fmtDateTime(ev.ts)}</td>
                          <td><Badge tone={ev.state === "motion" || ev.state === "occupied" ? "ok" : ev.state === "unoccupied" ? "muted" : "warn"}>{titleCase(ev.state)}</Badge></td>
                          <td className="font-mono text-xs">{ev.sensor_id || "—"}</td>
                          <td className="text-xs text-muted">{titleCase(ev.source)}{ev.is_demo ? " · demo" : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          </div>

          <SectionCard title="Wastage events in this room" subtitle="Rule-based and ML-assisted detections with their reasons and recommended actions.">
            {data.wastage_events.length === 0 ? (
              <p className="rounded-xl border border-dashed border-ice/15 px-4 py-6 text-center text-sm text-muted">No wastage events have been detected in this room yet.</p>
            ) : (
              <div className="space-y-2.5">
                {data.wastage_events.map((ev) => (
                  <div key={ev.id} className="rounded-xl border border-ice/10 bg-void/40 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={ev.severity === "critical" || ev.severity === "high" ? "crit" : ev.severity === "medium" ? "warn" : "info"}>{titleCase(ev.severity)}</Badge>
                        <Badge tone={ev.status === "open" ? "crit" : ev.status === "resolved" ? "ok" : "muted"}>{titleCase(ev.status)}</Badge>
                        <Badge tone="muted">Trigger: {titleCase(ev.trigger)}</Badge>
                        {ev.is_demo && <DemoBadge />}
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted"><Clock size={12} /> {fmtDateTime(ev.detected_at)}</span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-paper/90">{ev.detection_reason}</p>
                    <div className="mt-2 grid gap-2 text-xs text-muted sm:grid-cols-3">
                      <span>Power: <span className="font-mono text-paper">{fmtPower(ev.power_w)}</span> for {Math.round(ev.duration_seconds)}s</span>
                      <span>Estimated waste: <span className="font-mono text-paper">{fmtKwh(ev.estimated_wasted_kwh)}</span> · <span className="font-mono text-paper">{fmtMoney(ev.estimated_cost, currency)}</span></span>
                      <span>Occupancy at detection: <span className="text-paper">{titleCase(ev.occupancy_status)}</span>{ev.anomaly_score !== null ? ` · anomaly percentile ${(ev.anomaly_score * 100).toFixed(1)}%` : ""}</span>
                    </div>
                    <p className="mt-2 rounded-lg border border-electric/20 bg-electric/[0.06] px-3 py-2 text-xs leading-relaxed text-ice"><span className="font-semibold">Recommended action:</span> {ev.recommended_action}</p>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
