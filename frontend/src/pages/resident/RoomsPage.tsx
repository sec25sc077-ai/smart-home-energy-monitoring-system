import { Activity, ArrowUpRight, BatteryCharging, Gauge, RefreshCw, Users, Wifi, WifiOff, Zap } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import RoomDetailModal from "../../components/RoomDetailModal";
import SmartHomeMap from "../../components/SmartHomeMap";
import { Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Spinner } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtKwh, fmtPower, fmtTime, occupancyTone, titleCase, wastageTone } from "../../lib/format";
import type { RoomCard } from "../../lib/types";

interface RoomsResponse {
  household_id: number;
  count: number;
  rooms: RoomCard[];
}

export default function RoomsPage() {
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const { data, loading, error, reload } = useFetch<RoomsResponse>("/rooms");
  const debouncedReload = useDebouncedReload(reload, 1400);
  useLiveUpdates((event) => {
    if (["sim_tick", "reading", "occupancy", "ble", "wastage", "simulation", "device_status"].includes(event.type)) debouncedReload();
  });

  const rooms = data?.rooms || [];

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Room-wise Energy Monitoring"
        subtitle="Every room has its own ESP32 node with a PZEM energy sensor, PIR motion sensor and BLE receiver. Select a room for detailed consumption graphs."
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)} disabled={loading}>{loading ? <Spinner size={14} /> : "Refresh"}</Button>}
      />

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4">
          <div className="skeleton h-72 w-full" />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[...Array(6)].map((_, i) => <div key={i} className="skeleton h-48" />)}</div>
        </div>
      ) : rooms.length === 0 ? (
        <EmptyState icon={Gauge} title="No rooms yet" message="Rooms are provisioned automatically for a household. Ask the host to add rooms to this household." />
      ) : (
        <>
          <SectionCard
            title="Interactive smart home map"
            subtitle="Colour shows room status: green normal, orange unusual, red potential wastage, grey offline or no fresh data."
            actions={<span className="inline-flex items-center gap-2 text-xs text-muted">{rooms.some((r) => r.is_demo) && <DemoBadge />} {rooms.length} rooms</span>}
          >
            <SmartHomeMap rooms={rooms} onSelect={(room) => setSelectedRoomId(room.id)} showDemoBadge={false} />
          </SectionCard>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {rooms.map((room) => {
              const online = room.device_status === "online";
              return (
                <SectionCard key={room.id} className="flex flex-col">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-semibold text-paper">{room.name}</h3>
                        <Badge tone="muted">{titleCase(room.room_type)}</Badge>
                        {room.is_demo && <DemoBadge />}
                      </div>
                      <p className="mt-1 text-[11px] text-muted">{room.device_id ? `Node ${room.device_id}` : "No node assigned"} · threshold {fmtPower(room.threshold_w)}</p>
                    </div>
                    <span className="shrink-0"><Badge tone={wastageTone(room.wastage_status)} icon={Activity}>{titleCase(room.wastage_status)}</Badge></span>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-ice/10 bg-void/40 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Live power</p>
                      <p className="mt-1 font-display text-lg font-semibold text-paper">{room.current_power_w === null ? "No data" : fmtPower(room.current_power_w)}</p>
                    </div>
                    <div className="rounded-xl border border-ice/10 bg-void/40 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Today</p>
                      <p className="mt-1 font-display text-lg font-semibold text-paper">{fmtKwh(room.today_kwh)}</p>
                    </div>
                    <div className="rounded-xl border border-ice/10 bg-void/40 p-2.5">
                      <p className="text-[10px] uppercase tracking-wider text-muted">This month</p>
                      <p className="mt-1 font-display text-lg font-semibold text-paper">{fmtKwh(room.month_kwh)}</p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Badge tone={occupancyTone(room.occupancy_status)} icon={Users}>Occupancy: {titleCase(room.occupancy_status)}</Badge>
                    <Badge tone={online ? "ok" : "muted"} icon={online ? Wifi : WifiOff}>{online ? "Device online" : room.device_status === "missing" ? "No device" : "Device offline"}</Badge>
                    <span className="text-[11px] text-muted">Last reading {room.last_reading_at ? fmtTime(room.last_reading_at) : "—"}</span>
                  </div>

                  {room.wastage_status === "wastage" && room.wastage_reason && (
                    <p className="mt-3 rounded-lg border border-crit/25 bg-crit/[0.07] px-3 py-2 text-xs leading-relaxed text-rose-100">{room.wastage_reason}</p>
                  )}

                  <div className="mt-3">
                    <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted"><BatteryCharging size={12} className="text-cyan" /> Detected residents ({room.resident_count})</p>
                    {room.residents.length === 0 ? (
                      <p className="text-xs text-muted">No wearable identified in this room right now.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {room.residents.map((p) => (
                          <span key={p.resident_id} className="inline-flex items-center gap-1 rounded-lg border border-cyan/20 bg-cyan/[0.05] px-2 py-1 text-[11px] text-ice">
                            {p.full_name} <span className="font-mono text-[10px] text-muted">{p.rssi} dBm</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-3">
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">Connected sensors ({room.sensors.length})</p>
                    <div className="flex flex-wrap gap-1.5">
                      {room.sensors.map((s) => (
                        <span key={s.sensor_id} className="inline-flex items-center gap-1.5 rounded-lg border border-ice/10 bg-void/40 px-2 py-1 text-[11px] text-paper/85">
                          <i className={`h-1.5 w-1.5 rounded-full ${s.status === "online" ? "bg-ok" : s.status === "error" ? "bg-crit" : "bg-muted"}`} />
                          {titleCase(s.sensor_type)}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-1 items-end justify-between gap-2 pt-1">
                    <button type="button" onClick={() => setSelectedRoomId(room.id)} className="btn-secondary btn-sm" disabled={!online && room.current_power_w === null}>
                      <Zap size={13} /> Quick view
                    </button>
                    <Link to={`/app/rooms/${room.id}`} className="btn-ghost btn-sm text-ice">Full room page <ArrowUpRight size={14} /></Link>
                  </div>
                </SectionCard>
              );
            })}
          </div>
        </>
      )}

      <RoomDetailModal roomId={selectedRoomId} onClose={() => setSelectedRoomId(null)} />
    </div>
  );
}
