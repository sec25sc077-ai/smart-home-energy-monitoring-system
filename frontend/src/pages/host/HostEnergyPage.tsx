import { Activity, Gauge, Home, PlugZap, RefreshCw, Zap } from "lucide-react";
import { Badge, Button, DemoBadge, ErrorState, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtNum, fmtPower, titleCase } from "../../lib/format";

interface HostEnergy {
  totals: { households: number; today_kwh: number; month_kwh: number; current_power_w: number };
  households: {
    household_id: number; household_name: string; is_demo: boolean; simulation_status: string;
    current_power_w: number; main_power_w: number | null; rooms_power_w: number; voltage: number;
    today_kwh: number; month_kwh: number; today_cost: number; month_cost: number; currency: string;
    forecast_daily_kwh: number | null; forecast_monthly_cost: number | null; last_sync_at: string | null; last_reading_at: string | null;
  }[];
  recent_main_meter_readings: {
    id: number; household_id: number; household_name: string; device_id: string; ts: string; voltage: number; current_a: number; power_w: number; energy_kwh: number; frequency: number | null; power_factor: number | null; source: string; is_demo: boolean;
  }[];
}

export default function HostEnergyPage() {
  const { data, loading, error, reload } = useFetch<HostEnergy>("/host/energy");
  const debouncedReload = useDebouncedReload(reload, 2500);
  useLiveUpdates((event) => {
    if (["sim_tick", "reading", "simulation", "device_status"].includes(event.type)) debouncedReload();
  });

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Energy Consumption Monitoring"
        subtitle="Live and historical electricity readings across every household: main EB meter, room sum, daily and monthly consumption, and forecasted bills."
        actions={
          <>
            {loading && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
          </>
        }
      />

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-72 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Combined live load" value={fmtPower(data.totals.current_power_w)} icon={PlugZap} tone="cyan" hint="Main meter where available, else room sum" />
            <StatCard label="Energy today — all households" value={fmtKwh(data.totals.today_kwh)} icon={Zap} tone="info" hint={`${data.totals.households} household(s)`} />
            <StatCard label="Energy this month" value={fmtKwh(data.totals.month_kwh)} icon={Gauge} tone="warn" hint="Since the 1st of the current month" />
            <StatCard label="Recent main-meter rows" value={data.recent_main_meter_readings.length} icon={Activity} tone="ok" hint="Latest 40 raw main meter readings" />
          </div>

          <SectionCard title="Household energy monitor" subtitle="Live power, daily/monthly energy, forecast and last readings for each household.">
            <div className="table-wrap">
              <table className="table-base min-w-[1120px]">
                <thead>
                  <tr><th>Household</th><th className="text-right">Main meter</th><th className="text-right">Room sum</th><th className="text-right">Total live</th><th className="text-right">Today</th><th className="text-right">This month</th><th className="text-right">Forecast next day</th><th className="text-right">Forecast month cost</th><th>Last reading</th></tr>
                </thead>
                <tbody>
                  {data.households.map((h) => (
                    <tr key={h.household_id}>
                      <td>
                        <p className="font-medium text-paper">{h.household_name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">{h.is_demo && <DemoBadge />}<Badge tone={h.simulation_status === "running" ? "cyan" : "muted"}>{titleCase(h.simulation_status)}</Badge></div>
                      </td>
                      <td className="text-right font-mono text-xs">{h.main_power_w !== null ? fmtPower(h.main_power_w) : <span className="text-muted">No data</span>}</td>
                      <td className="text-right font-mono text-xs">{fmtPower(h.rooms_power_w)}</td>
                      <td className="text-right font-mono text-xs text-cyan">{fmtPower(h.current_power_w)}<span className="block text-[10px] text-muted">{fmtNum(h.voltage, 0)} V</span></td>
                      <td className="text-right font-mono text-xs">{fmtKwh(h.today_kwh)}<span className="block text-[10px] text-muted">{fmtMoney(h.today_cost, h.currency)}</span></td>
                      <td className="text-right font-mono text-xs">{fmtKwh(h.month_kwh)}<span className="block text-[10px] text-muted">{fmtMoney(h.month_cost, h.currency)}</span></td>
                      <td className="text-right font-mono text-xs">{h.forecast_daily_kwh !== null ? fmtKwh(h.forecast_daily_kwh) : "—"}</td>
                      <td className="text-right font-mono text-xs">{h.forecast_monthly_cost !== null ? fmtMoney(h.forecast_monthly_cost, h.currency) : "—"}</td>
                      <td className="text-xs text-muted">{h.last_reading_at ? fmtDateTime(h.last_reading_at) : "—"}<span className="block text-[10px]">sync {h.last_sync_at ? fmtDateTime(h.last_sync_at) : "—"}</span></td>
                    </tr>
                  ))}
                  {data.households.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-sm text-muted">No households registered yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard title="Recent main-meter readings" subtitle="Raw rows stored from main EB meter nodes (source: simulation or hardware). Values are shown as received, after validation.">
            {data.recent_main_meter_readings.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">No main-meter readings stored yet. Register a main_meter device or run simulation mode.</p>
            ) : (
              <div className="table-wrap">
                <table className="table-base min-w-[980px]">
                  <thead><tr><th>Timestamp</th><th>Household</th><th>Device</th><th className="text-right">Voltage</th><th className="text-right">Current</th><th className="text-right">Power</th><th className="text-right">Energy</th><th className="text-right">Freq / PF</th><th>Source</th></tr></thead>
                  <tbody>
                    {data.recent_main_meter_readings.map((r) => (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap text-xs text-muted">{fmtDateTime(r.ts)}</td>
                        <td className="text-xs text-paper">{r.household_name}</td>
                        <td className="font-mono text-[11px] text-muted">{r.device_id}</td>
                        <td className="text-right font-mono text-xs">{fmtNum(r.voltage, 1)} V</td>
                        <td className="text-right font-mono text-xs">{fmtNum(r.current_a, 2)} A</td>
                        <td className="text-right font-mono text-xs text-cyan">{fmtPower(r.power_w)}</td>
                        <td className="text-right font-mono text-xs">{fmtKwh(r.energy_kwh, 4)}</td>
                        <td className="text-right font-mono text-[11px] text-muted">{r.frequency !== null ? `${fmtNum(r.frequency, 1)} Hz` : "—"} / {r.power_factor !== null ? fmtNum(r.power_factor, 2) : "—"}</td>
                        <td><div className="flex flex-wrap items-center gap-1.5"><Badge tone={r.source === "simulation" ? "cyan" : "ok"}>{titleCase(r.source)}</Badge>{r.is_demo && <DemoBadge />}</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted"><Home size={12} /> Main meter data comes from the household's main_meter node. When no main meter exists, dashboards fall back to the sum of room monitors.</p>
          </SectionCard>
        </>
      )}
    </div>
  );
}
