import { Activity, Bath, BedDouble, CookingPot, Laptop, Sofa, Wifi, WifiOff, Users, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { fmtPower } from "../lib/format";
import type { RoomCard } from "../lib/types";
import { cn, DemoBadge } from "./ui";

const ROOM_ICONS: Record<string, LucideIcon> = {
  living: Sofa,
  bedroom: BedDouble,
  kitchen: CookingPot,
  bathroom: Bath,
  study: Laptop,
};

const STATUS_STYLE: Record<string, { ring: string; dot: string; label: string; chip: string }> = {
  normal: { ring: "border-ok/35 shadow-[0_0_22px_-10px_rgba(34,197,94,0.7)]", dot: "bg-ok", label: "Normal", chip: "text-ok border-ok/30 bg-ok/10" },
  unusual: { ring: "border-warn/45 shadow-[0_0_22px_-10px_rgba(245,158,11,0.8)]", dot: "bg-warn", label: "Unusual", chip: "text-warn border-warn/30 bg-warn/10" },
  wastage: { ring: "border-crit/60 shadow-[0_0_24px_-8px_rgba(239,68,68,0.85)]", dot: "bg-crit animate-pulse", label: "Wastage", chip: "text-crit border-crit/35 bg-crit/10" },
  offline: { ring: "border-ice/10 opacity-80", dot: "bg-muted", label: "Offline", chip: "text-muted border-ice/15 bg-ice/5" },
};

function occupancyLabel(status: string) {
  if (status === "occupied") return { text: "Occupied", cls: "text-ok" };
  if (status === "uncertain") return { text: "Presence uncertain", cls: "text-warn" };
  if (status === "unoccupied") return { text: "Unoccupied", cls: "text-muted" };
  return { text: "No sensor data", cls: "text-muted" };
}

export default function SmartHomeMap({
  rooms,
  onSelect,
  interactive = true,
  showDemoBadge = true,
}: {
  rooms: RoomCard[];
  onSelect?: (room: RoomCard) => void;
  interactive?: boolean;
  showDemoBadge?: boolean;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-ice/10 bg-gradient-to-br from-deep via-void to-deep p-4 sm:p-5">
      <div className="pointer-events-none absolute inset-0 bg-grid bg-[length:42px_42px] opacity-50" />
      <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-electric/20 blur-3xl" />
      <div className="relative">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-paper">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-cyan" />
            </span>
            Smart Home — Live Room Map
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-ok" /> Normal</span>
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-warn" /> Unusual</span>
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-crit" /> Wastage</span>
            <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-muted" /> Offline</span>
            {showDemoBadge && rooms.some((r) => r.is_demo) && <DemoBadge />}
          </div>
        </div>

        {rooms.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No rooms have been set up for this household yet.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {rooms.map((room) => {
              const Icon = ROOM_ICONS[room.room_type] || Activity;
              const style = STATUS_STYLE[room.wastage_status] || STATUS_STYLE.offline;
              const occ = occupancyLabel(room.occupancy_status);
              const online = room.device_status === "online";
              const tile = (
                <div
                  className={cn(
                    "group relative h-full rounded-2xl border bg-panel/70 p-3.5 text-left backdrop-blur transition duration-200",
                    style.ring,
                    interactive && "hover:-translate-y-0.5 hover:bg-panel"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-electric/25 to-cyan/10 text-ice">
                        <Icon size={18} />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-paper">{room.name}</p>
                        <p className={cn("text-[11px]", occ.cls)}>{occ.text}</p>
                      </div>
                    </div>
                    <span className={cn("mt-1 h-2.5 w-2.5 rounded-full", style.dot)} title={style.label} />
                  </div>

                  <div className="mt-3 flex items-end justify-between gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.14em] text-muted">Live load</p>
                      <p className="font-display text-lg font-semibold text-paper">
                        {room.current_power_w === null ? "No data" : fmtPower(room.current_power_w)}
                      </p>
                    </div>
                    <span className={cn("chip", style.chip)}>{style.label}</span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      {online ? <Wifi size={12} className="text-ok" /> : <WifiOff size={12} className="text-muted" />}
                      {online ? "Sensor online" : "Sensor offline"}
                    </span>
                    <span className="inline-flex items-center gap-1" title="Residents identified by BLE">
                      <Users size={12} className={room.resident_count ? "text-cyan" : undefined} />
                      {room.resident_count} resident{room.resident_count === 1 ? "" : "s"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Zap size={12} className="text-electric" />
                      {room.today_kwh.toFixed(2)} kWh today
                    </span>
                  </div>

                  {room.residents.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {room.residents.map((p) => (
                        <span key={p.resident_id} className="rounded-md border border-cyan/20 bg-cyan/5 px-1.5 py-0.5 text-[10px] text-ice">
                          {p.full_name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
              return interactive && onSelect ? (
                <button key={room.id} type="button" onClick={() => onSelect(room)} className="h-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60 rounded-2xl" aria-label={`Open ${room.name} details`}>
                  {tile}
                </button>
              ) : (
                <div key={room.id} className="h-full">{tile}</div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
