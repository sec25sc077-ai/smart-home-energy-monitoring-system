import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowLeftRight,
  BellRing,
  Globe2,
  RefreshCw,
  ShieldAlert,
  Users,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import HoloGlobe from "../components/HoloGlobe";
import SimControls from "../components/SimControls";
import { ErrorNote, Panel, RiskBadge, SkeletonRows, StatCard } from "../components/ui";
import { useLiveFeed } from "../hooks/useLiveFeed";
import { api, ENDPOINTS } from "../lib/api";
import { compactNumber, dateTime, money, riskStyles, SCENARIO_LABELS, shortDate } from "../lib/format";
import type { DashboardSummary, SimulationStatus } from "../lib/types";

const RISK_ORDER = ["low", "moderate", "high", "critical"] as const;

export default function OverviewPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [simStatus, setSimStatus] = useState<SimulationStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const refreshTimer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const [dashboard, simulation] = await Promise.all([
        api<DashboardSummary>(ENDPOINTS.dashboard),
        api<SimulationStatus>(`${ENDPOINTS.simulation}/status`).catch(() => null),
      ]);
      setSummary(dashboard);
      setSimStatus(simulation);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const scheduleRefresh = useCallback(() => {
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(load, 500);
  }, [load]);

  const { state: liveState, events } = useLiveFeed(true, (event) => {
    if (["transactions", "dataset_reset", "models_retrained"].includes(event.type)) {
      scheduleRefresh();
    }
  });

  const totals = summary?.totals;
  const distribution = summary?.risk_distribution;
  const distributionData = RISK_ORDER.map((key) => ({
    key,
    name: riskStyles[key].label,
    value: distribution?.[key] ?? 0,
    color: riskStyles[key].hex,
  }));
  const totalRisk = distributionData.reduce((sum, item) => sum + item.value, 0) || 1;

  const liveTransactions = events
    .filter((event) => event.type === "transactions")
    .flatMap((event) => event.data?.transactions ?? [])
    .slice(0, 6);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">
            operations snapshot
          </p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">
            Global financial crime posture
          </h2>
          <p className="mt-1 text-xs text-mist">
            Live view of simulated transaction monitoring, behavioural anomalies and network risk.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="chip border-white/10 text-mist">
            <span className={`h-1.5 w-1.5 rounded-full ${liveState === "open" ? "bg-neon" : "bg-amber"}`} />
            {liveState === "open" ? "realtime" : "offline"}
          </span>
          <button
            onClick={load}
            className="chip border-white/10 text-mist transition hover:border-neon/30 hover:text-neon"
          >
            <RefreshCw className="h-3 w-3" /> refresh
          </button>
        </div>
      </div>

      {error && <ErrorNote message={error} />}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Transaction volume"
          value={loading ? "" : money(totals?.transaction_volume ?? 0, "USD", true)}
          hint={`${compactNumber(totals?.transactions ?? 0)} transactions monitored`}
          icon={<Wallet className="h-4 w-4" />}
          loading={loading}
        />
        <StatCard
          label="Accounts monitored"
          value={loading ? "" : compactNumber(totals?.accounts ?? 0)}
          hint={`${totals?.cross_border_transactions ?? 0} cross-border transfers`}
          icon={<Users className="h-4 w-4" />}
          tone="muted"
          loading={loading}
        />
        <StatCard
          label="Open alerts"
          value={loading ? "" : totals?.open_alerts ?? 0}
          hint={`${totals?.alerts ?? 0} alerts generated in total`}
          icon={<BellRing className="h-4 w-4" />}
          tone="amber"
          loading={loading}
        />
        <StatCard
          label="High / critical transactions"
          value={loading ? "" : totals?.high_risk_transactions ?? 0}
          hint="requires human investigator review"
          icon={<ShieldAlert className="h-4 w-4" />}
          tone="danger"
          loading={loading}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          <Panel
            title="Transaction activity"
            subtitle="Daily simulated volume and transaction count"
            action={<span className="label">last {summary?.activity?.length ?? 0} days</span>}
          >
            {loading ? (
              <div className="h-[220px] skeleton" />
            ) : (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={summary?.activity ?? []} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="volumeFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#39FF88" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="#39FF88" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                      dataKey="day"
                      tickFormatter={shortDate}
                      tick={{ fill: "#81938A", fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={24}
                    />
                    <YAxis
                      tickFormatter={(value) => compactNumber(Number(value))}
                      tick={{ fill: "#81938A", fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "#07140F",
                        border: "1px solid rgba(57,255,136,0.2)",
                        borderRadius: 10,
                        fontSize: 11,
                        color: "#E8F5ED",
                      }}
                      formatter={(value, name) =>
                        name === "volume" ? money(Number(value), "USD", true) : Number(value)
                      }
                    />
                    <Area
                      type="monotone"
                      dataKey="volume"
                      stroke="#39FF88"
                      strokeWidth={1.8}
                      fill="url(#volumeFill)"
                      animationDuration={800}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          <Panel
            title="Recent alerts"
            subtitle="Highest-priority detections awaiting review"
            action={
              <Link to="/investigations" className="text-[11px] text-neon hover:underline">
                open investigation centre →
              </Link>
            }
            dense
          >
            {loading ? (
              <div className="p-4">
                <SkeletonRows rows={5} cols={4} />
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {(summary?.recent_alerts ?? []).slice(0, 6).map((alert) => (
                  <Link
                    key={alert.id}
                    to={`/investigations?alert=${alert.id}`}
                    className="flex items-center gap-3 px-4 py-2.5 transition hover:bg-neon/[0.04]"
                  >
                    <RiskBadge category={alert.category} score={alert.risk_score} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs text-paper">{alert.title}</p>
                      <p className="font-mono text-[10px] text-mist">
                        {alert.account_id} · {dateTime(alert.created_at)}
                      </p>
                    </div>
                    <span className="font-mono text-[10px] uppercase text-mist">{alert.status}</span>
                  </Link>
                ))}
                {(summary?.recent_alerts ?? []).length === 0 && (
                  <p className="px-4 py-6 text-center text-xs text-mist">No alerts generated yet.</p>
                )}
              </div>
            )}
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Global fund-flow" subtitle="Simulated cross-border corridors" dense>
            <div className="h-[280px]">
              <HoloGlobe routes={summary?.routes ?? []} />
            </div>
          </Panel>

          <Panel title="Risk distribution" subtitle="Scored transactions by priority band">
            <div className="flex items-center gap-4">
              <div className="relative h-[132px] w-[132px] shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={distributionData}
                      dataKey="value"
                      innerRadius={42}
                      outerRadius={60}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {distributionData.map((entry) => (
                        <Cell key={entry.key} fill={entry.color} fillOpacity={0.85} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        background: "#07140F",
                        border: "1px solid rgba(57,255,136,0.2)",
                        borderRadius: 8,
                        fontSize: 11,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                  <div>
                    <p className="font-display text-lg text-paper">{compactNumber(totalRisk)}</p>
                    <p className="font-mono text-[8px] uppercase tracking-widest text-mist">scored</p>
                  </div>
                </div>
              </div>
              <div className="flex-1 space-y-1.5">
                {distributionData.map((entry) => (
                  <div key={entry.key} className="flex items-center gap-2 text-[11px]">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: entry.color }} />
                    <span className="text-mist">{entry.name}</span>
                    <span className="ml-auto font-mono text-paper">{entry.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </Panel>

          <Panel title="Simulation control" subtitle="Inject synthetic scenarios through the live pipeline">
            <SimControls status={simStatus} onChange={load} compact />
          </Panel>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel
          title="Recently flagged transactions"
          subtitle="Scored by the Isolation Forest, XGBoost and network engine"
          action={
            <Link to="/transactions" className="text-[11px] text-neon hover:underline">
              transaction monitor →
            </Link>
          }
          dense
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head px-4 py-2">transaction</th>
                  <th className="table-head px-3 py-2">route</th>
                  <th className="table-head px-3 py-2 text-right">amount</th>
                  <th className="table-head px-3 py-2">risk</th>
                  <th className="table-head px-4 py-2">time</th>
                </tr>
              </thead>
              <tbody>
                {(summary?.recent_suspicious ?? []).slice(0, 7).map((tx) => (
                  <tr key={tx.id} className="hover-row border-b border-white/[0.03]">
                    <td className="px-4 py-2 font-mono text-[11px] text-paper">{tx.id}</td>
                    <td className="px-3 py-2 font-mono text-[10px] text-mist">
                      {tx.sender_id} → {tx.receiver_id}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-[11px] text-paper">
                      {money(tx.amount, tx.currency)}
                    </td>
                    <td className="px-3 py-2">
                      <RiskBadge category={tx.risk_category} score={tx.risk_score} />
                    </td>
                    <td className="px-4 py-2 font-mono text-[10px] text-mist">{dateTime(tx.timestamp)}</td>
                  </tr>
                ))}
                {(summary?.recent_suspicious ?? []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-xs text-mist">
                      No high-risk transactions detected yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel
          title="Live detection stream"
          subtitle="Realtime model output from the simulation engine"
          action={<Activity className="h-4 w-4 text-neon" />}
          dense
        >
          <div className="max-h-[290px] overflow-y-auto">
            {liveTransactions.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-mist">
                Waiting for the next simulation tick. Start a stream to see live scoring.
              </div>
            ) : (
              liveTransactions.map((tx: any) => (
                <div key={tx.transaction_id} className="border-b border-white/[0.04] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <ArrowLeftRight className="h-3 w-3 text-neon" />
                    <span className="font-mono text-[10px] text-paper">
                      {tx.sender_id} → {tx.receiver_id}
                    </span>
                    <span className="ml-auto font-mono text-[11px] text-paper">
                      {money(tx.amount, tx.currency)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <RiskBadge category={tx.category} score={tx.risk_score} />
                    <span className="truncate font-mono text-[9px] text-mist">
                      {SCENARIO_LABELS[tx.scenario ?? ""] ?? "live"} ·{" "}
                      {tx.reasons?.[0]?.label ?? "baseline behaviour"}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </Panel>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-2.5 text-[10px] text-mist">
        <Globe2 className="h-3.5 w-3.5 text-neon/70" />
        All figures are computed from synthetic accounts and transactions. Risk bands are investigation
        priorities; no transaction is blocked automatically.
      </div>
    </div>
  );
}
