import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowUpRight,
  Bot,
  CalendarClock,
  ChevronRight,
  ClipboardList,
  Filter,
  Loader2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import clsx from "clsx";
import NetworkGraph from "../components/NetworkGraph";
import {
  Button,
  EmptyState,
  ErrorNote,
  Panel,
  RiskBadge,
  ScoreMeter,
  Spinner,
} from "../components/ui";
import { api, ENDPOINTS } from "../lib/api";
import { dateTime, money } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import type { Alert, GraphPayload } from "../lib/types";

interface AlertDetailPayload {
  alert: Alert & { transaction_ids: string[]; model_version: string };
  account: { id: string; holder: string; country: string; kyc_status: string; verified_income: number; account_type: string };
  transactions: {
    id: string;
    sender: string;
    receiver: string;
    amount: number;
    currency: string;
    timestamp: string;
    type: string;
    cross_border: boolean;
    scenario?: string;
  }[];
  network: {
    risk_score: number;
    cycles: number;
    funding_accounts: number;
    distribution_accounts: number;
    rapid_sequences: number;
    paths: string[][];
  };
  network_graph: GraphPayload;
  investigations: { id: number; investigator: string; status: string; notes: string; created_at: string }[];
  disclaimer: string;
}

const STATUS_OPTIONS = ["open", "reviewing", "escalated", "closed"];

export default function InvestigationsPage() {
  const { hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const activeAlert = params.get("alert");
  const [alerts, setAlerts] = useState<(Alert & { holder_name?: string | null })[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<AlertDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ text: string; source: string } | null>(null);
  const [summarising, setSummarising] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api<{ items: Alert[]; total: number }>(ENDPOINTS.alerts, {
        params: { limit: 100, status: statusFilter || undefined, category: categoryFilter || undefined },
      });
      setAlerts(response.items);
      setTotal(response.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load alerts");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setSummary(null);
    try {
      const response = await api<AlertDetailPayload>(`${ENDPOINTS.alerts}/${id}`);
      setDetail(response);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load alert");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!activeAlert && alerts.length > 0) {
      const next = new URLSearchParams(params);
      next.set("alert", alerts[0].id);
      setParams(next, { replace: true });
    }
  }, [alerts, activeAlert, params, setParams]);

  useEffect(() => {
    if (activeAlert) loadDetail(activeAlert);
  }, [activeAlert, loadDetail]);

  const selectAlert = (id: string) => {
    const next = new URLSearchParams(params);
    next.set("alert", id);
    setParams(next, { replace: true });
  };

  const generateSummary = async () => {
    if (!activeAlert) return;
    setSummarising(true);
    try {
      const response = await api<{ answer: string; source: string }>(ENDPOINTS.assistantInvestigate, {
        method: "POST",
        body: { alert_id: activeAlert, question: "Summarise this alert for the investigation record." },
      });
      setSummary({ text: response.answer, source: response.source });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Assistant unavailable");
    } finally {
      setSummarising(false);
    }
  };

  const updateStatus = async (status: string) => {
    if (!activeAlert) return;
    setBusy(status);
    try {
      await api(`${ENDPOINTS.alerts}/${activeAlert}`, { method: "PATCH", body: { status } });
      await Promise.all([loadAlerts(), loadDetail(activeAlert)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update the alert status");
    } finally {
      setBusy(null);
    }
  };

  const logInvestigation = async () => {
    if (!activeAlert) return;
    setBusy("investigate");
    try {
      await api(`${ENDPOINTS.alerts}/${activeAlert}/investigations`, {
        method: "POST",
        params: { notes: notes || "Case opened from investigation centre." },
      });
      setNotes("");
      await loadDetail(activeAlert);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open investigation");
    } finally {
      setBusy(null);
    }
  };

  const counts = useMemo(() => {
    const map: Record<string, number> = { critical: 0, high: 0, moderate: 0, low: 0 };
    alerts.forEach((alert) => (map[alert.category] = (map[alert.category] ?? 0) + 1));
    return map;
  }, [alerts]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">casework</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">Investigation centre</h2>
          <p className="mt-1 text-xs text-mist">
            {total} alerts · <span className="text-rose-300">{counts.critical} critical</span> ·{" "}
            <span className="text-amber">{counts.high} high</span> · human review required for every case
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="h-3.5 w-3.5 text-mist" />
          <select className="field w-32 py-1.5 text-[11px]" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
          <select className="field w-32 py-1.5 text-[11px]" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
            <option value="">All bands</option>
            {["low", "moderate", "high", "critical"].map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && <ErrorNote message={error} />}

      <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
        <Panel dense title="Alert queue" subtitle="Sorted by model priority" className="max-h-[860px] overflow-hidden">
          <div className="h-[calc(100%-0px)] max-h-[790px] overflow-y-auto">
            {loading ? (
              <div className="p-4">
                <Spinner label="Loading alerts" />
              </div>
            ) : alerts.length === 0 ? (
              <div className="p-4">
                <EmptyState title="No alerts" description="Run a simulation scenario to generate detections." />
              </div>
            ) : (
              alerts.map((alert) => (
                <button
                  key={alert.id}
                  onClick={() => selectAlert(alert.id)}
                  className={clsx(
                    "flex w-full flex-col gap-1 border-b border-white/[0.04] px-4 py-2.5 text-left transition",
                    activeAlert === alert.id ? "bg-neon/[0.07]" : "hover:bg-white/[0.03]"
                  )}
                >
                  <div className="flex items-center gap-2">
                    <RiskBadge category={alert.category} score={alert.risk_score} />
                    <span className="ml-auto font-mono text-[9px] uppercase text-mist">{alert.status}</span>
                  </div>
                  <p className="line-clamp-2 text-[11px] leading-snug text-paper">{alert.title}</p>
                  <div className="flex items-center gap-2 font-mono text-[9px] text-mist">
                    <span>{alert.account_id}</span>
                    <span>·</span>
                    <span>{dateTime(alert.created_at)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </Panel>

        <div className="min-w-0">
          {detailLoading && (
            <Panel>
              <Spinner label="Loading evidence bundle" />
            </Panel>
          )}
          {!detailLoading && !detail && (
            <Panel>
              <EmptyState
                icon={<ShieldAlert className="h-5 w-5" />}
                title="Select an alert"
                description="Open any alert from the queue to review its model evidence, transaction timeline and network."
              />
            </Panel>
          )}

          {detail && (
            <div className="space-y-4">
              <Panel>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <RiskBadge category={detail.alert.category} score={detail.alert.risk_score} size="md" />
                      <span className="chip border-white/10 text-mist">{detail.alert.id}</span>
                      <span className="chip border-white/10 text-mist">{detail.alert.status}</span>
                    </div>
                    <h3 className="mt-2 font-display text-lg font-medium text-paper">{detail.alert.title}</h3>
                    <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-mist">{detail.alert.summary}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/accounts/${detail.account.id}`}
                      className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-neon transition hover:border-neon/40"
                    >
                      account profile <ArrowUpRight className="inline h-3 w-3" />
                    </Link>
                    <Button size="sm" variant="outline" onClick={generateSummary} disabled={summarising}>
                      {summarising ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                      AI summary
                    </Button>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                    <p className="label">account</p>
                    <p className="mt-0.5 font-mono text-xs text-paper">{detail.account.id}</p>
                    <p className="text-[10px] text-mist">{detail.account.holder}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                    <p className="label">country / kyc</p>
                    <p className="mt-0.5 text-xs text-paper">{detail.account.country}</p>
                    <p className="text-[10px] capitalize text-mist">{detail.account.kyc_status}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                    <p className="label">verified income</p>
                    <p className="mt-0.5 text-xs text-paper">
                      {money(detail.account.verified_income, "USD", true)}
                    </p>
                    <p className="text-[10px] capitalize text-mist">{detail.account.account_type}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                    <p className="label">model version</p>
                    <p className="mt-0.5 font-mono text-xs text-paper">{detail.alert.model_version}</p>
                    <p className="text-[10px] text-mist">{dateTime(detail.alert.created_at)}</p>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <ScoreMeter label="Behaviour" value={detail.alert.factors?.behaviour ?? 0} color="#39FF88" />
                  <ScoreMeter label="Network" value={detail.alert.factors?.graph ?? 0} color="#00C878" />
                  <ScoreMeter label="Temporal" value={detail.alert.factors?.temporal ?? 0} color="#FFB020" />
                  <ScoreMeter label="Identity" value={detail.alert.factors?.identity ?? 0} color="#FF8A3D" />
                </div>
              </Panel>

              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Why this alert fired" subtitle="Contributing model and network indicators">
                  <div className="space-y-2">
                    {detail.alert.reasons?.length ? (
                      detail.alert.reasons.map((reason, index) => (
                        <div key={`${reason.code}-${index}`} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs text-paper">{reason.label}</p>
                            <span className="font-mono text-[10px] text-amber">+{reason.weight.toFixed(1)}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-mist">{reason.detail}</p>
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-mist">No individual indicator exceeded its threshold.</p>
                    )}
                  </div>
                  <p className="mt-3 text-[9px] leading-relaxed text-mist/70">{detail.disclaimer}</p>
                </Panel>

                <Panel title="Network context" subtitle="Connectivity is an investigative estimate">
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    {[
                      ["graph risk", `${detail.network.risk_score.toFixed(0)}/100`],
                      ["cycles", String(detail.network.cycles)],
                      ["funding accounts", String(detail.network.funding_accounts)],
                      ["distribution accounts", String(detail.network.distribution_accounts)],
                      ["rapid sequences", String(detail.network.rapid_sequences)],
                    ].map(([label, value]) => (
                      <div key={label} className="flex justify-between rounded-md border border-white/[0.05] px-2 py-1.5">
                        <span className="text-mist">{label}</span>
                        <span className="font-mono text-paper">{value}</span>
                      </div>
                    ))}
                  </div>
                  {(detail.network.paths ?? []).length > 0 && (
                    <div className="mt-3">
                      <p className="label">paths</p>
                      <div className="mt-1 space-y-1">
                        {detail.network.paths.slice(0, 4).map((path, index) => (
                          <p key={index} className="font-mono text-[9px] leading-relaxed text-mist">
                            {path.join(" → ")}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                  {detail.network_graph?.nodes?.length > 0 && (
                    <div className="mt-3">
                      <NetworkGraph
                        nodes={detail.network_graph.nodes.slice(0, 24)}
                        edges={detail.network_graph.edges.slice(0, 60)}
                        height={220}
                        selectedId={detail.alert.account_id}
                      />
                    </div>
                  )}
                </Panel>
              </div>

              <Panel title="Supporting transactions" subtitle="Evidence linked to this alert" dense>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left">
                    <thead>
                      <tr className="border-b border-white/[0.06]">
                        <th className="table-head px-4 py-2">id</th>
                        <th className="table-head px-3 py-2">route</th>
                        <th className="table-head px-3 py-2 text-right">amount</th>
                        <th className="table-head px-3 py-2">cross-border</th>
                        <th className="table-head px-4 py-2">timestamp</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.transactions.slice(0, 12).map((tx) => (
                        <tr key={tx.id} className="border-b border-white/[0.03]">
                          <td className="px-4 py-2 font-mono text-[10px] text-paper">{tx.id}</td>
                          <td className="px-3 py-2 font-mono text-[10px] text-mist">
                            {tx.sender} → {tx.receiver}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[11px] text-paper">
                            {money(tx.amount, tx.currency)}
                          </td>
                          <td className="px-3 py-2 font-mono text-[9px] uppercase text-mist">
                            {tx.cross_border ? "yes" : "no"}
                          </td>
                          <td className="px-4 py-2 font-mono text-[10px] text-mist">{dateTime(tx.timestamp)}</td>
                        </tr>
                      ))}
                      {detail.transactions.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-xs text-mist">
                            No linked transactions were stored with this alert.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Panel>

              {summary && (
                <Panel title="AI investigation summary" action={<Bot className="h-4 w-4 text-neon" />}>
                  <p className="whitespace-pre-line text-[11px] leading-relaxed text-paper/90">{summary.text}</p>
                  <p className="mt-2 font-mono text-[9px] uppercase tracking-wider text-mist">
                    source: {summary.source === "gemini" ? "gemini" : "local rule-based fallback"} · AI cannot
                    alter model scores
                  </p>
                </Panel>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                <Panel
                  title="Case management"
                  subtitle="Human review actions"
                  action={
                    <Button size="sm" variant="ghost" onClick={loadDetail.bind(null, detail.alert.id)}>
                      refresh
                    </Button>
                  }
                >
                  <div className="flex flex-wrap gap-1.5">
                    {STATUS_OPTIONS.map((status) => (
                      <button
                        key={status}
                        disabled={!hasRole("senior_analyst") || !!busy}
                        onClick={() => updateStatus(status)}
                        className={clsx(
                          "rounded-md border px-2.5 py-1.5 text-[11px] capitalize transition",
                          detail.alert.status === status
                            ? "border-neon/40 bg-neon/10 text-neon"
                            : "border-white/10 text-mist hover:text-paper",
                          !hasRole("senior_analyst") && "opacity-50"
                        )}
                      >
                        {busy === status ? "saving…" : status}
                      </button>
                    ))}
                  </div>
                  {!hasRole("senior_analyst") && (
                    <p className="mt-2 text-[10px] text-mist">
                      Status changes require a senior analyst role — sign in with the senior demo account to test this.
                    </p>
                  )}
                  <div className="mt-4 space-y-2">
                    <label className="label">investigation note</label>
                    <textarea
                      rows={3}
                      className="field resize-none text-xs"
                      placeholder="Document verification steps, source-of-funds requests or escalation reasons…"
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                    />
                    <Button size="sm" variant="outline" onClick={logInvestigation} disabled={!!busy}>
                      <ClipboardList className="h-3.5 w-3.5" /> Open investigation record
                    </Button>
                  </div>
                </Panel>

                <Panel title="Case timeline" subtitle="Recorded investigation activity" dense>
                  <div className="max-h-[300px] overflow-y-auto">
                    {(detail.investigations ?? []).length === 0 && (
                      <p className="px-4 py-6 text-center text-xs text-mist">
                        No investigation records yet. Opening one adds an auditable entry.
                      </p>
                    )}
                    {detail.investigations.map((entry) => (
                      <div key={entry.id} className="flex gap-3 border-b border-white/[0.04] px-4 py-2.5">
                        <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neon/70" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] text-paper">
                            {entry.investigator} · <span className="capitalize text-mist">{entry.status}</span>
                          </p>
                          <p className="text-[10px] text-mist">{dateTime(entry.created_at)}</p>
                          {entry.notes && <p className="mt-1 text-[11px] text-paper/80">{entry.notes}</p>}
                        </div>
                        <ChevronRight className="h-3.5 w-3.5 text-mist" />
                      </div>
                    ))}
                  </div>
                </Panel>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
