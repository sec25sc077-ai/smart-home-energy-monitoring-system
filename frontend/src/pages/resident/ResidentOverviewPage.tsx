import { Activity, AlertTriangle, Bell, BrainCircuit, Building2, CalendarDays, Gauge, Home, Lightbulb, PlugZap, RefreshCw, TrendingDown, UserRound, Wallet, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EnergyAreaChart, SimpleBarChart } from "../../components/Charts";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import RoomDetailModal from "../../components/RoomDetailModal";
import SmartHomeMap from "../../components/SmartHomeMap";
import { Alert, AnimatedNumber, Badge, Button, DemoBadge, EmptyState, ErrorState, Meter, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtNum, fmtPower, fmtTime, relativeTime, severityTone, titleCase } from "../../lib/format";
import type { DailyPoint, ForecastPayload, NotificationRow, RoomCard } from "../../lib/types";

interface DashboardData {
  household: { id: number; name: string; address: string; is_demo: boolean };
  range: { label: string; date_from: string; date_to: string };
  currency: string;
  tariff_rate: number;
  current_power_w: number;
  current_power: { household_power_w: number; main_power_w: number | null; rooms_power_w: number; main_available: boolean; voltage: number; last_reading_at: string | null; rooms_reported: number };
  today_kwh: number;
  today_cost: number;
  period_kwh: number;
  period_cost: number;
  month_kwh: number;
  month_cost: number;
  estimated_monthly_bill: number;
  monthly_budget: number;
  energy_saved_kwh: number;
  energy_saved_cost: number;
  energy_saved_note: string;
  active_rooms: number;
  rooms_total: number;
  connected_devices: number;
  devices_total: number;
  active_warnings: number;
  open_wastage_events: number;
  series: DailyPoint[];
  rooms: RoomCard[];
  forecast: ForecastPayload;
  simulation_status: string;
  data_contains_demo: boolean;
  last_sync_at: string | null;
  unread_notifications: number;
  me: { resident_id: number; full_name: string; wearable_id: string | null; current_room_name: string | null; today_kwh: number; today_cost: number; period_kwh: number; period_cost: number } | null;
}

export default function ResidentOverviewPage() {
  const { user } = useAuth();
  const [range, setRange] = useState<RangeState>({ range: "7d" });
  const [selectedRoomId, setSelectedRoomId] = useState<number | null>(null);
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<DashboardData>("/resident/dashboard", params, [params.range, params.date_from, params.date_to]);
  const { data: alertsData, reload: reloadAlerts } = useFetch<{ notifications: NotificationRow[] }>("/resident/notifications", { limit: 4 });

  const debouncedReload = useDebouncedReload(reload, 1200);
  const debouncedAlerts = useDebouncedReload(reloadAlerts, 2500);
  const { connected } = useLiveUpdates((event) => {
    if (["sim_tick", "reading", "occupancy", "ble", "wastage", "simulation", "device_status"].includes(event.type)) debouncedReload();
    if (["notification", "wastage"].includes(event.type)) debouncedAlerts();
  });

  const currency = data?.currency || "INR";
  const forecast = data?.forecast;
  const budgetPct = data && data.monthly_budget > 0 ? (data.estimated_monthly_bill / data.monthly_budget) * 100 : 0;
  const next7 = forecast?.next_7_days || [];

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title={`Welcome back, ${(user?.full_name || "Resident").split(" ")[0]}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {data?.household.name || "Your household"} · live energy overview
            {data?.data_contains_demo && <DemoBadge />}
            {data?.simulation_status === "running" && <Badge tone="cyan" pulse>Simulation running</Badge>}
            {connected && <Badge tone="ok" pulse>Real-time connected</Badge>}
          </span>
        }
        actions={
          <>
            {loading && data && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
          </>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <DateFilter value={range} onChange={setRange} />
        {data && (
          <p className="text-[11px] text-muted">
            Last data sync: <span className="font-medium text-paper/90">{fmtDateTime(data.last_sync_at)}</span> · Last reading: <span className="font-medium text-paper/90">{data.current_power.last_reading_at ? fmtTime(data.current_power.last_reading_at) : "—"}</span>
          </p>
        )}
      </div>

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Current household load"
              loading={!data}
              value={data ? <AnimatedNumber value={data.current_power_w} format={(n) => fmtPower(n)} /> : "—"}
              icon={PlugZap}
              tone="cyan"
              hint={data ? (data.current_power.main_available ? `Main meter ${fmtPower(data.current_power.main_power_w)} · rooms ${fmtPower(data.current_power.rooms_power_w)}` : `Sum of ${data.current_power.rooms_reported} room meter(s) · ${data.current_power.voltage} V`) : undefined}
            />
            <StatCard
              label="Today's energy"
              loading={!data}
              value={data ? <AnimatedNumber value={data.today_kwh} format={(n) => fmtKwh(n)} /> : "—"}
              icon={Zap}
              tone="info"
              hint={data ? `Estimated cost today: ${fmtMoney(data.today_cost, currency)}` : undefined}
            />
            <StatCard
              label="Estimated electricity cost"
              loading={!data}
              value={data ? <AnimatedNumber value={data.month_cost} format={(n) => fmtMoney(n, currency)} /> : "—"}
              icon={Wallet}
              tone="warn"
              hint={data ? `This month so far at ${fmtMoney(data.tariff_rate, currency)}/kWh. Projected bill: ${fmtMoney(data.estimated_monthly_bill, currency)}` : undefined}
            />
            <StatCard
              label="Monthly consumption"
              loading={!data}
              value={data ? <AnimatedNumber value={data.month_kwh} format={(n) => fmtKwh(n)} /> : "—"}
              icon={CalendarDays}
              tone="info"
              hint={
                data ? (
                  data.monthly_budget > 0 ? (
                    <span className="block">
                      <span className="mb-1 flex justify-between gap-2"><span>Projected bill vs budget {fmtMoney(data.monthly_budget, currency)}</span><span className={budgetPct > 100 ? "text-crit" : budgetPct > 80 ? "text-warn" : "text-ok"}>{fmtNum(budgetPct, 0)}%</span></span>
                      <Meter value={data.estimated_monthly_bill} max={data.monthly_budget} tone={budgetPct > 100 ? "crit" : budgetPct > 80 ? "warn" : "ok"} />
                    </span>
                  ) : (
                    "No monthly budget is set yet"
                  )
                ) : undefined
              }
            />
            <StatCard
              label="Energy saved (vs prior 30-day average)"
              loading={!data}
              value={data ? <AnimatedNumber value={data.energy_saved_kwh} format={(n) => fmtKwh(n)} /> : "—"}
              icon={TrendingDown}
              tone="ok"
              hint={data ? <span title={data.energy_saved_note}>≈ {fmtMoney(data.energy_saved_cost, currency)} estimated for {data.range.label.toLowerCase()}. Not a guaranteed saving.</span> : undefined}
            />
            <StatCard
              label="Active rooms"
              loading={!data}
              value={data ? `${data.active_rooms} / ${data.rooms_total}` : "—"}
              icon={Home}
              tone="info"
              hint="Rooms with a fresh, online sensor"
            />
            <StatCard
              label="Connected devices"
              loading={!data}
              value={data ? `${data.connected_devices} / ${data.devices_total}` : "—"}
              icon={Gauge}
              tone={data && data.connected_devices < data.devices_total ? "warn" : "ok"}
              hint="ESP32 nodes reporting online"
            />
            <StatCard
              label="Active warnings"
              loading={!data}
              value={data ? data.active_warnings : "—"}
              icon={AlertTriangle}
              tone={data && data.active_warnings > 0 ? "crit" : "ok"}
              hint={data ? `${data.open_wastage_events} open wastage event(s) · ${data.unread_notifications} unread alert(s)` : undefined}
            />
          </div>

          {/* My energy strip */}
          {data?.me && (
            <SectionCard
              title={<span className="inline-flex items-center gap-2"><UserRound size={16} className="text-cyan" /> My energy snapshot</span>}
              actions={<Link to="/app/me" className="btn-secondary btn-sm">View my energy</Link>}
            >
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted">Resident</p>
                  <p className="mt-1 truncate text-sm font-semibold text-paper">{data.me.full_name}</p>
                  <p className="mt-0.5 truncate text-[11px] text-muted">Wearable <span className="font-mono text-ice">{data.me.wearable_id || "not assigned"}</span></p>
                </div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted">Current room (BLE)</p>
                  <p className="mt-1 truncate text-sm font-semibold text-paper">{data.me.current_room_name || "Not detected in any room"}</p>
                  <p className="mt-0.5 text-[11px] text-muted">RSSI gives an approximate room only</p>
                </div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted">My energy today</p>
                  <p className="mt-1 text-sm font-semibold text-paper">{fmtKwh(data.me.today_kwh)} <span className="font-normal text-muted">· {fmtMoney(data.me.today_cost, currency)}</span></p>
                  <p className="mt-0.5 text-[11px] text-muted">Individual + equal shared split</p>
                </div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted">My energy · {data.range.label}</p>
                  <p className="mt-1 text-sm font-semibold text-paper">{fmtKwh(data.me.period_kwh)} <span className="font-normal text-muted">· {fmtMoney(data.me.period_cost, currency)}</span></p>
                  <p className="mt-0.5 text-[11px] text-muted">See “My Energy” for the full breakdown</p>
                </div>
              </div>
            </SectionCard>
          )}

          {/* Smart home map */}
          <SectionCard
            title="Smart home visualisation"
            subtitle="Select a room to open its live monitoring details."
            actions={<Link to="/app/rooms" className="btn-secondary btn-sm">All room cards</Link>}
          >
            {data ? (
              <SmartHomeMap rooms={data.rooms} onSelect={(room) => setSelectedRoomId(room.id)} />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-36" />)}
              </div>
            )}
          </SectionCard>

          {/* Trend + forecast */}
          <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
            <SectionCard
              title={`Energy consumption — ${data?.range.label || "period"}`}
              subtitle="Daily room-level consumption in kWh. Missing points are shown as zero, never invented."
              actions={data?.data_contains_demo ? <DemoBadge /> : undefined}
            >
              {data ? (
                <>
                  <div className="mb-3 flex flex-wrap gap-4 text-xs text-muted">
                    <span>Period total: <span className="font-mono font-semibold text-paper">{fmtKwh(data.period_kwh)}</span></span>
                    <span>Period cost: <span className="font-mono font-semibold text-paper">{fmtMoney(data.period_cost, currency)}</span></span>
                    <span>Daily average: <span className="font-mono font-semibold text-paper">{fmtKwh(data.period_kwh / Math.max(Number(data.range.date_to ? 1 : 1) * Math.max(data.series.length, 1), 1))}</span></span>
                  </div>
                  <EnergyAreaChart data={data.series} xKey="date" yKey="kwh" height={260} unit="kWh" name="Consumption" />
                </>
              ) : (
                <div className="skeleton h-[280px] w-full" />
              )}
            </SectionCard>

            <SectionCard
              title={<span className="inline-flex items-center gap-2"><BrainCircuit size={16} className="text-cyan" /> Forecast (XGBoost)</span>}
              subtitle={forecast?.disclosure}
            >
              {forecast ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-electric/25 bg-electric/[0.07] p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Next day forecast</p>
                      <p className="mt-1 font-display text-xl font-semibold text-paper">{forecast.daily ? fmtKwh(forecast.daily.predicted_kwh) : "—"}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{forecast.daily ? `≈ ${fmtMoney(forecast.daily.predicted_cost, currency)} · ${forecast.daily.method === "xgboost" ? "XGBoost" : "mean baseline"}` : "Not available yet"}</p>
                    </div>
                    <div className="rounded-xl border border-cyan/20 bg-cyan/[0.05] p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Next month forecast</p>
                      <p className="mt-1 font-display text-xl font-semibold text-paper">{forecast.monthly ? fmtKwh(forecast.monthly.predicted_kwh) : "—"}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{forecast.monthly ? `≈ ${fmtMoney(forecast.monthly.predicted_cost, currency)} · ${forecast.monthly.method === "xgboost" ? "XGBoost" : "mean baseline"}` : "Not available yet"}</p>
                    </div>
                  </div>
                  {next7.length > 0 && <SimpleBarChart data={next7} xKey="date" yKey="predicted_kwh" height={140} unit="kWh" name="Predicted" color="#00CFFF" />}
                  {(forecast.daily || forecast.monthly) && (
                    <div className="rounded-xl border border-ice/10 bg-void/40 px-3 py-2.5 text-[11px] leading-relaxed text-muted">
                      {(() => {
                        const f = forecast.daily || forecast.monthly!;
                        if (f.method !== "xgboost") return <>Method: mean baseline (fewer than 21 days of history). No XGBoost accuracy is claimed.</>;
                        return (
                          <span className="flex flex-wrap gap-x-3 gap-y-1">
                            <span>Model <span className="font-mono text-ice">{f.model_version}</span></span>
                            <span>MAE <span className="font-mono text-paper">{f.mae !== null ? fmtNum(f.mae, 2) : "—"}</span> kWh</span>
                            <span>RMSE <span className="font-mono text-paper">{f.rmse !== null ? fmtNum(f.rmse, 2) : "—"}</span></span>
                            <span>MAPE <span className="font-mono text-paper">{f.mape_pct !== null ? `${fmtNum(f.mape_pct, 1)}%` : "—"}</span></span>
                            <span className="text-muted/70">(time-ordered holdout)</span>
                          </span>
                        );
                      })()}
                    </div>
                  )}
                </div>
              ) : (
                <div className="skeleton h-56 w-full" />
              )}
            </SectionCard>
          </div>

          {/* Alerts + quick links */}
          <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
            <SectionCard
              title={<span className="inline-flex items-center gap-2"><Bell size={16} className="text-cyan" /> Latest alerts</span>}
              actions={<Link to="/app/notifications" className="btn-secondary btn-sm">Open notification centre</Link>}
            >
              {!alertsData ? (
                <div className="space-y-2"><div className="skeleton h-14" /><div className="skeleton h-14" /></div>
              ) : alertsData.notifications.length === 0 ? (
                <EmptyState icon={Bell} title="No alerts yet" message="Wastage, unusual consumption, budget and device alerts will appear here." />
              ) : (
                <div className="space-y-2">
                  {alertsData.notifications.map((n) => (
                    <Link key={n.id} to="/app/notifications" className="block rounded-xl border border-ice/10 bg-void/40 px-3.5 py-3 transition hover:border-electric/35">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-sm font-semibold text-paper">
                          {!n.is_read && <span className="h-1.5 w-1.5 rounded-full bg-cyan" />}
                          {n.title}
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <Badge tone={severityTone(n.severity)}>{titleCase(n.severity)}</Badge>
                          <span className="text-[11px] text-muted">{relativeTime(n.created_at)}</span>
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{n.message}</p>
                    </Link>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard title="Quick actions" subtitle="Jump straight to the tool you need.">
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { to: "/app/me", icon: UserRound, label: "My energy", text: "Personal attribution" },
                  { to: "/app/household", icon: Building2, label: "Household", text: "Meter & room balance" },
                  { to: "/app/recommendations", icon: Lightbulb, label: "Save energy", text: "Personalised tips" },
                  { to: "/app/analytics", icon: Activity, label: "Analytics", text: "Charts & reports" },
                ].map((item) => (
                  <Link key={item.to} to={item.to} className="group rounded-xl border border-ice/10 bg-void/40 p-3 transition hover:border-electric/40 hover:bg-panel/70">
                    <item.icon size={17} className="text-cyan" />
                    <p className="mt-2 text-sm font-semibold text-paper">{item.label}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{item.text}</p>
                  </Link>
                ))}
              </div>
            </SectionCard>
          </div>
        </>
      )}

      <RoomDetailModal roomId={selectedRoomId} onClose={() => setSelectedRoomId(null)} />
    </div>
  );
}
