import { BatteryCharging, CalendarDays, Info, MapPin, RefreshCw, TrendingDown, TrendingUp, UserRound, Users, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { EnergyAreaChart, SimpleBarChart } from "../../components/Charts";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import { Alert, AnimatedNumber, Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtNum } from "../../lib/format";

interface ResidentEnergyData {
  resident: {
    id: number;
    full_name: string;
    email: string;
    household_id: number;
    wearable_id: string | null;
    wearable_status: string;
    wearable_battery_pct: number | null;
    last_detected_at: string | null;
    current_room_id: number | null;
    current_room_name: string | null;
    current_room_rssi: number | null;
    presence_note: string;
  } | null;
  message?: string;
  range: { label: string; date_from: string; date_to: string };
  period_kwh: number;
  period_cost: number;
  previous_period_kwh: number;
  change_pct: number | null;
  individual_kwh: number;
  shared_kwh: number;
  today_kwh: number;
  week_kwh: number;
  month_kwh: number;
  month_cost: number;
  series: { date: string; kwh: number; cost: number }[];
  by_room: { room_id: number; room_name: string; individual_kwh: number; shared_kwh: number; total_kwh: number; cost: number }[];
  household_rooms_kwh: number;
  household_attributed_kwh: number;
  household_unassigned_kwh: number;
  attribution_method: string;
  tariff_rate: number;
  currency: string;
}

export default function ResidentEnergyPage() {
  const [range, setRange] = useState<RangeState>({ range: "30d" });
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<ResidentEnergyData>("/resident/energy", params, [params.range, params.date_from, params.date_to]);
  const debouncedReload = useDebouncedReload(reload, 1500);
  useLiveUpdates((event) => {
    if (["sim_tick", "reading", "occupancy", "ble", "wastage", "simulation"].includes(event.type)) debouncedReload();
  });

  const currency = data?.currency || "INR";
  const resident = data?.resident;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Individual Energy Monitoring"
        subtitle="Your personal energy profile, based on wearable identification in rooms. Shared rooms are split equally between identified residents; unidentified consumption stays unassigned."
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)} disabled={loading}>{loading ? "Refreshing…" : "Refresh"}</Button>}
      />

      <DateFilter value={range} onChange={setRange} />

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div>
      ) : !resident ? (
        <EmptyState icon={UserRound} title="No resident profile linked" message={data.message || "Ask the host to link a resident profile to your account."} />
      ) : (
        <>
          {/* Profile card */}
          <SectionCard>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3.5">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-electric to-cyan text-xl font-bold text-white shadow-glow">
                  {resident.full_name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg font-semibold text-paper">{resident.full_name}</h2>
                    <Badge tone={resident.wearable_status === "active" ? "ok" : "muted"} icon={BatteryCharging}>{resident.wearable_status === "active" ? "Wearable active" : resident.wearable_status === "inactive" ? "Wearable inactive" : "No wearable"}</Badge>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span className="inline-flex items-center gap-1"><BatteryCharging size={13} className="text-cyan" /> Band: <span className="font-mono text-ice">{resident.wearable_id || "not assigned"}</span></span>
                    {resident.wearable_battery_pct !== null && <span>Battery: {resident.wearable_battery_pct}%</span>}
                    <span>Last detected: {fmtDateTime(resident.last_detected_at)}</span>
                  </p>
                </div>
              </div>
              <div className="rounded-xl border border-cy/20 border-ice/10 bg-void/40 px-4 py-3 sm:min-w-[240px]">
                <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted"><MapPin size={12} className="text-cyan" /> Current room (BLE estimate)</p>
                <p className="mt-1 text-sm font-semibold text-paper">{resident.current_room_name || "Not currently detected"}</p>
                <p className="mt-0.5 text-[11px] text-muted">{resident.current_room_rssi !== null ? `RSSI ${resident.current_room_rssi} dBm · approximate` : "No recent BLE sighting"}</p>
              </div>
            </div>
            <p className="mt-3 flex items-start gap-2 rounded-lg border border-ice/10 bg-ice/[0.03] px-3 py-2 text-[11px] leading-relaxed text-muted">
              <Info size={13} className="mt-0.5 shrink-0 text-ice" /> {resident.presence_note}
            </p>
          </SectionCard>

          {/* Metric cards */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="My energy today" loading={loading && !data} value={<AnimatedNumber value={data.today_kwh} format={(n) => fmtKwh(n)} />} icon={CalendarDays} tone="info" hint={`≈ ${fmtMoney(data.today_kwh * data.tariff_rate, currency)} at ${fmtMoney(data.tariff_rate, currency)}/kWh`} />
            <StatCard label="Last 7 days" loading={loading && !data} value={<AnimatedNumber value={data.week_kwh} format={(n) => fmtKwh(n)} />} icon={TrendingUp} tone="cyan" hint="Attributed energy including equal shared splits" />
            <StatCard label="This month" loading={loading && !data} value={<AnimatedNumber value={data.month_kwh} format={(n) => fmtKwh(n)} />} icon={Wallet} tone="warn" hint={`Estimated cost: ${fmtMoney(data.month_cost, currency)}`} />
            <StatCard
              label={`Selected period · ${data.range.label}`}
              loading={loading && !data}
              value={<AnimatedNumber value={data.period_kwh} format={(n) => fmtKwh(n)} />}
              icon={UserRound}
              tone="ok"
              hint={
                <span className="block">
                  ≈ {fmtMoney(data.period_cost, currency)} · Previous period: {fmtKwh(data.previous_period_kwh)}
                  {data.change_pct !== null && (
                    <span className={`mt-1 inline-flex items-center gap-1 font-semibold ${data.change_pct > 0 ? "text-warn" : "text-ok"}`}>
                      {data.change_pct > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />} {data.change_pct > 0 ? "+" : ""}{fmtNum(data.change_pct, 1)}% vs previous period
                    </span>
                  )}
                </span>
              }
            />
          </div>

          {/* Attribution split */}
          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard title="How your energy is attributed" className="lg:col-span-1">
              <div className="space-y-2.5">
                <div className="rounded-xl border border-electric/25 bg-electric/[0.07] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted">Direct individual use</p>
                  <p className="mt-1 font-display text-xl font-semibold text-paper">{fmtKwh(data.individual_kwh)}</p>
                  <p className="mt-0.5 text-[11px] text-muted">You were the only identified resident in the room.</p>
                </div>
                <div className="rounded-xl border border-cyan/20 bg-cyan/[0.05] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted">Shared use (your equal share)</p>
                  <p className="mt-1 font-display text-xl font-semibold text-paper">{fmtKwh(data.shared_kwh)}</p>
                  <p className="mt-0.5 text-[11px] text-muted">Two or more residents identified in the same room: split equally.</p>
                </div>
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">{data.attribution_method}</p>
            </SectionCard>

            <SectionCard title={`Your energy trend — ${data.range.label}`} subtitle="Daily attributed kWh and estimated cost." actions={data.range && <DemoBadge />} className="lg:col-span-2">
              <EnergyAreaChart data={data.series} xKey="date" yKey="kwh" height={230} unit="kWh" name="My energy" />
            </SectionCard>
          </div>

          {/* By room */}
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Energy by room" subtitle="Where your attributed energy came from in this period.">
              {data.by_room.length === 0 ? (
                <EmptyState icon={UserRound} title="No attributed energy in this period" message="Your wearable must be identified by a room BLE receiver while that room draws power. Try a wider date range." />
              ) : (
                <>
                  <SimpleBarChart data={data.by_room} xKey="room_name" yKey="total_kwh" height={210} unit="kWh" name="My energy" color="#1677FF" />
                  <div className="table-wrap mt-3">
                    <table className="table-base min-w-[420px]">
                      <thead><tr><th>Room</th><th className="text-right">Individual</th><th className="text-right">Shared share</th><th className="text-right">Total</th><th className="text-right">Cost</th></tr></thead>
                      <tbody>
                        {data.by_room.map((row) => (
                          <tr key={row.room_id}>
                            <td className="font-medium text-paper">{row.room_name}</td>
                            <td className="text-right font-mono text-xs">{fmtKwh(row.individual_kwh)}</td>
                            <td className="text-right font-mono text-xs">{fmtKwh(row.shared_kwh)}</td>
                            <td className="text-right font-mono text-xs font-semibold text-cyan">{fmtKwh(row.total_kwh)}</td>
                            <td className="text-right font-mono text-xs">{fmtMoney(row.cost, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </SectionCard>

            <SectionCard title="Household context" subtitle="Your attributed energy is shown next to everyone else's, including unassigned consumption.">
              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex justify-between gap-2 text-xs"><span className="text-muted">Total room-level consumption</span><span className="font-mono font-semibold text-paper">{fmtKwh(data.household_rooms_kwh)}</span></div>
                  <div className="flex h-3 overflow-hidden rounded-full bg-ice/10">
                    {data.household_rooms_kwh > 0 && (
                      <>
                        <div className="bg-gradient-to-r from-electric to-cyan" style={{ width: `${Math.min((data.household_attributed_kwh / data.household_rooms_kwh) * 100, 100)}%` }} title="Attributed to identified residents" />
                        <div className="flex-1 bg-ice/15" title="Unassigned" />
                      </>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
                    <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-cyan" /> Attributed to residents: <span className="font-mono text-paper">{fmtKwh(data.household_attributed_kwh)}</span></span>
                    <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-ice/30" /> Unassigned: <span className="font-mono text-paper">{fmtKwh(data.household_unassigned_kwh)}</span></span>
                  </div>
                </div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
                  <p className="flex items-center gap-2 text-xs font-semibold text-paper"><Users size={14} className="text-cyan" /> Unassigned energy is not given to anyone</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">
                    When no wearable is identified in a room, its consumption is kept as unassigned rather than being split across residents. This keeps individual figures honest, even if it means the household total is higher than the sum of individual profiles.
                  </p>
                </div>
                <Alert tone="info" title="What this means">
                  {data.period_kwh > 0 ? `During ${data.range.label.toLowerCase()} you were attributed ${fmtKwh(data.period_kwh)}, which is ${fmtNum(data.household_rooms_kwh > 0 ? (data.period_kwh / data.household_rooms_kwh) * 100 : 0, 1)}% of total room-level consumption in the household.` : `No energy was attributed to you during ${data.range.label.toLowerCase()}.`}
                </Alert>
              </div>
            </SectionCard>
          </div>
        </>
      )}
    </div>
  );
}
