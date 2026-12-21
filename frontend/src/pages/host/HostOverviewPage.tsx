import { AlertTriangle, BellRing, BrainCircuit, Building2, Cpu, Database, FlaskConical, Gauge, Mail, RefreshCw, Server, ShieldCheck, Users, Wifi, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { SimpleBarChart } from "../../components/Charts";
import { Badge, Button, DemoBadge, ErrorState, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtPower, relativeTime, titleCase } from "../../lib/format";

interface HostDashboard {
  totals: {
    households: number; households_active: number; residents: number; rooms: number; devices: number; devices_online: number;
    sensors: number; sensors_online: number; open_wastage: number; unread_alerts: number; wastage_events_7d: number; wastage_cost_7d: number;
    today_kwh: number; month_kwh: number; today_cost: number; households_simulating: number;
  };
  households: { id: number; name: string; is_active: boolean; is_demo: boolean; simulation_status: string; residents: number; rooms: number; devices_total: number; devices_online: number; current_power_w: number; today_kwh: number; month_kwh: number; month_cost: number; open_wastage: number; unread_alerts: number; currency: string }[];
  wastage_trend: { date: string; count: number }[];
  recent_audit: { id: number; actor_email: string; actor_role: string; action: string; entity: string; entity_id: number | null; detail: string | null; created_at: string }[];
  system: {
    environment: string; database: string; email_provider: string; email_configured: boolean;
    mqtt: { enabled?: boolean; connected?: boolean; broker?: string; last_error?: string | null };
    simulation_tick_seconds: number; anomaly_model: Record<string, unknown> | null; websocket_clients: number;
  };
}

export default function HostOverviewPage() {
  const { data, loading, error, reload } = useFetch<HostDashboard>("/host/dashboard");
  const debouncedReload = useDebouncedReload(reload, 2000);
  useLiveUpdates((event) => {
    if (["sim_tick", "wastage", "notification", "simulation", "reading"].includes(event.type)) debouncedReload();
  });

  const t = data?.totals;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Host Console — Overview"
        subtitle="Owner-only operations centre for every household, resident, ESP32 node, ML model and audit record."
        actions={
          <>
            {loading && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
            <Link to="/host/simulation" className="btn-primary btn-sm"><FlaskConical size={14} /> Simulation Mode</Link>
          </>
        }
      />

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data || !t ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(8)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div>
          <div className="skeleton h-72 w-full" />
        </>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Registered households" value={`${t.households_active} / ${t.households}`} icon={Building2} tone="info" hint={`${t.households_simulating} running simulation`} />
            <StatCard label="Registered residents" value={t.residents} icon={Users} tone="info" hint={`${t.rooms} rooms provisioned`} />
            <StatCard label="Devices online" value={`${t.devices_online} / ${t.devices}`} icon={Cpu} tone={t.devices_online < t.devices ? "warn" : "ok"} hint={`Sensors online: ${t.sensors_online} / ${t.sensors}`} />
            <StatCard label="Open wastage events" value={t.open_wastage} icon={AlertTriangle} tone={t.open_wastage > 0 ? "crit" : "ok"} hint={`${t.wastage_events_7d} event(s) in 7 days · est. ${fmtMoney(t.wastage_cost_7d, "INR")}`} />
            <StatCard label="Energy today (all households)" value={fmtKwh(t.today_kwh)} icon={Zap} tone="cyan" hint={`≈ ${fmtMoney(t.today_cost, "INR")} at household tariffs`} />
            <StatCard label="Energy this month" value={fmtKwh(t.month_kwh)} icon={Gauge} tone="info" hint="Sum of room-level monitors (main meter fallback)" />
            <StatCard label="Unread alerts" value={t.unread_alerts} icon={BellRing} tone={t.unread_alerts > 0 ? "warn" : "ok"} hint="Across every household" />
            <StatCard label="Real-time dashboard clients" value={data.system.websocket_clients} icon={Wifi} tone="ok" hint={`Simulation tick: ${data.system.simulation_tick_seconds}s`} />
          </div>

          <SectionCard
            title="Households at a glance"
            subtitle="Live power, daily and monthly energy, device connectivity and open issues per household."
            actions={<Link to="/host/households" className="btn-secondary btn-sm">Manage households</Link>}
          >
            <div className="table-wrap">
              <table className="table-base min-w-[980px]">
                <thead>
                  <tr><th>Household</th><th>Status</th><th className="text-right">Live power</th><th className="text-right">Today</th><th className="text-right">This month</th><th className="text-right">Devices</th><th className="text-right">Residents / rooms</th><th className="text-right">Issues</th></tr>
                </thead>
                <tbody>
                  {data.households.map((h) => (
                    <tr key={h.id}>
                      <td>
                        <Link to="/host/households" className="font-medium text-paper hover:text-cyan">{h.name}</Link>
                        <span className="mt-1 flex flex-wrap gap-1.5">{h.is_demo && <DemoBadge />}</span>
                      </td>
                      <td>
                        <div className="flex flex-col gap-1">
                          <Badge tone={h.is_active ? "ok" : "muted"}>{h.is_active ? "Active" : "Inactive"}</Badge>
                          <Badge tone={h.simulation_status === "running" ? "cyan" : "muted"} pulse={h.simulation_status === "running"}>{titleCase(h.simulation_status)}</Badge>
                        </div>
                      </td>
                      <td className="text-right font-mono text-xs text-cyan">{fmtPower(h.current_power_w)}</td>
                      <td className="text-right font-mono text-xs">{fmtKwh(h.today_kwh)}</td>
                      <td className="text-right font-mono text-xs">{fmtKwh(h.month_kwh)}<span className="block text-[10px] text-muted">{fmtMoney(h.month_cost, h.currency)}</span></td>
                      <td className="text-right font-mono text-xs"><span className={h.devices_online < h.devices_total ? "text-warn" : "text-ok"}>{h.devices_online}</span> / {h.devices_total}</td>
                      <td className="text-right font-mono text-xs">{h.residents} / {h.rooms}</td>
                      <td className="text-right text-xs">
                        <span className={h.open_wastage > 0 ? "text-crit" : "text-muted"}>{h.open_wastage} wastage</span>
                        <span className="block text-[10px] text-muted">{h.unread_alerts} unread alert(s)</span>
                      </td>
                    </tr>
                  ))}
                  {data.households.length === 0 && (
                    <tr><td colSpan={8} className="py-8 text-center text-sm text-muted">No households registered yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <div className="grid gap-4 xl:grid-cols-[1.1fr_1fr]">
            <SectionCard title="Wastage events — last 14 days" subtitle="Number of wastage events detected per day across all households (rule + ML).">
              {data.wastage_trend.length ? <SimpleBarChart data={data.wastage_trend} xKey="date" yKey="count" height={220} unit="events" name="Events" color="#EF4444" /> : <p className="py-10 text-center text-sm text-muted">No wastage events in the last 14 days.</p>}
            </SectionCard>

            <SectionCard title="System health" subtitle="Configuration reported by the backend. Secrets are never shown in the browser.">
              <div className="grid gap-2 text-xs">
                {[
                  { icon: Server, label: "Environment", value: titleCase(data.system.environment) },
                  { icon: Database, label: "Database", value: data.system.database },
                  { icon: Mail, label: "Email OTP provider", value: data.system.email_configured ? titleCase(data.system.email_provider) : `${titleCase(data.system.email_provider)} (not configured)` },
                  { icon: Wifi, label: "MQTT bridge", value: data.system.mqtt?.enabled ? (data.system.mqtt?.connected ? "Connected" : "Enabled, not connected") : "Disabled (REST ingestion active)" },
                  { icon: BrainCircuit, label: "Isolation Forest", value: data.system.anomaly_model && "trained_at" in data.system.anomaly_model ? `Trained on ${String(data.system.anomaly_model.rows ?? "—")} rows` : "Not trained yet" },
                  { icon: FlaskConical, label: "Simulation tick interval", value: `${data.system.simulation_tick_seconds} s` },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3 rounded-xl border border-ice/10 bg-void/40 px-3 py-2.5">
                    <span className="inline-flex items-center gap-2 text-muted"><row.icon size={14} className="text-cyan" /> {row.label}</span>
                    <span className="text-right font-medium text-paper">{row.value}</span>
                  </div>
                ))}
              </div>
              <Link to="/host/settings" className="btn-secondary btn-sm mt-3">Open system settings</Link>
            </SectionCard>
          </div>

          <SectionCard
            title={<span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-cyan" /> Recent host actions</span>}
            subtitle="Every host action is written to the audit log with actor, entity and timestamp."
            actions={<Link to="/host/security" className="btn-secondary btn-sm">Full audit log</Link>}
          >
            {data.recent_audit.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">No audit records yet.</p>
            ) : (
              <div className="space-y-1.5">
                {data.recent_audit.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ice/[0.06] bg-void/30 px-3 py-2 text-xs">
                    <span className="min-w-0">
                      <span className="font-mono text-cyan">{a.action}</span>
                      <span className="text-muted"> · {a.entity}{a.entity_id !== null ? ` #${a.entity_id}` : ""}</span>
                      {a.detail && <span className="block truncate text-muted/80 sm:inline sm:pl-2">{a.detail}</span>}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted" title={fmtDateTime(a.created_at)}>{relativeTime(a.created_at)}</span>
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
