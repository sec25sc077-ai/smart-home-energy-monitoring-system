import { Check, Clock, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Select, Spinner, StatCard } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtPower, titleCase } from "../../lib/format";
import type { WastageEventRow } from "../../lib/types";
import type { HouseholdRow } from "../../lib/types";

interface HostWastageResponse {
  open_count: number;
  by_severity: Record<string, number>;
  by_trigger: Record<string, number>;
  count: number;
  events: WastageEventRow[];
}

export default function HostWastagePage() {
  const [householdId, setHouseholdId] = useState("");
  const [status, setStatus] = useState("");
  const [range, setRange] = useState("30d");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const params = { household_id: householdId || undefined, status: status || undefined, range };
  const { data, loading, error, reload } = useFetch<HostWastageResponse>("/host/wastage", params, [householdId, status, range]);
  const { data: householdsData } = useFetch<{ households: HouseholdRow[] }>("/host/households");
  const households = householdsData?.households || [];

  const updateStatus = async (id: number, next: string) => {
    setFeedback(null); setActionError(null); setBusyId(id);
    try {
      const res = await api<{ message: string }>(`/host/wastage/${id}`, { method: "PATCH", body: { status: next } });
      setFeedback(res.message);
      await reload(true);
    } catch (err) {
      setActionError((err as ApiError).detail || "Could not update the wastage event.");
    } finally {
      setBusyId(null);
    }
  };

  const events = data?.events || [];
  const totalCost = events.reduce((sum, ev) => sum + Number(ev.estimated_cost || 0), 0);

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Wastage Detection Records"
        subtitle="Every rule-based, ML-flagged and combined wastage event across all households, with reason, severity, recommended action and case status."
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)} disabled={loading}>{loading ? <Spinner size={14} /> : "Refresh"}</Button>}
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-72 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Open wastage events" value={data.open_count} icon={ShieldAlert} tone={data.open_count > 0 ? "crit" : "ok"} hint="All households · all time" />
            <StatCard label="Events in current filter" value={data.count} icon={ShieldAlert} tone="info" hint="Selected household, status and range" />
            <StatCard label="Estimated cost of waste (filtered)" value={fmtMoney(totalCost, "INR")} icon={ShieldAlert} tone="warn" hint="Estimate = event power × duration × tariff" />
            <StatCard label="By trigger / severity" value={`${data.by_trigger.rule || 0} / ${data.by_trigger.ml || 0} / ${data.by_trigger.combined || 0}`} icon={ShieldAlert} tone="cyan" hint={`Rule / ML / Combined · High+Critical: ${(data.by_severity.high || 0) + (data.by_severity.critical || 0)}`} />
          </div>

          <SectionCard
            title="Event records"
            subtitle="Acknowledge an event when the resident has been informed; resolve or dismiss it once the appliance is switched off or the event is judged acceptable."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Select value={householdId} onChange={(e) => setHouseholdId(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by household">
                  <option value="">All households</option>
                  {households.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </Select>
                <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by status">
                  <option value="">All statuses</option>
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </Select>
                <Select value={range} onChange={(e) => setRange(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by period">
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="month">This month</option>
                </Select>
              </div>
            }
          >
            {events.length === 0 ? (
              <EmptyState icon={ShieldAlert} title="No wastage events match the filters" message="Try a wider period, another household or clear the status filter." />
            ) : (
              <div className="space-y-3">
                {events.map((ev) => (
                  <div key={ev.id} className="rounded-xl border border-ice/10 bg-void/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-paper">{ev.household_name || `Household #${ev.household_id}`} · {ev.room_name}</span>
                        <Badge tone={ev.severity === "critical" || ev.severity === "high" ? "crit" : ev.severity === "medium" ? "warn" : "info"}>{titleCase(ev.severity)}</Badge>
                        <Badge tone={ev.status === "open" ? "crit" : ev.status === "resolved" ? "ok" : "muted"}>{titleCase(ev.status)}</Badge>
                        <Badge tone="muted">Trigger: {ev.trigger === "ml" ? "ML anomaly" : titleCase(ev.trigger)}</Badge>
                        {ev.is_demo && <DemoBadge />}
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted"><Clock size={12} /> {fmtDateTime(ev.detected_at)}</span>
                    </div>
                    <p className="mt-2.5 text-sm leading-relaxed text-paper/90">{ev.detection_reason}</p>
                    <div className="mt-2.5 grid gap-2 text-xs text-muted sm:grid-cols-2 lg:grid-cols-4">
                      <span>Power: <span className="font-mono text-paper">{fmtPower(ev.power_w)}</span> · {Math.round(ev.duration_seconds)} s</span>
                      <span>Occupancy: <span className="text-paper">{titleCase(ev.occupancy_status)}</span></span>
                      <span>Estimated waste: <span className="font-mono text-paper">{fmtKwh(ev.estimated_wasted_kwh)}</span> · <span className="font-mono text-paper">{fmtMoney(ev.estimated_cost, "INR")}</span></span>
                      <span>Status: <span className="text-paper">{titleCase(ev.status)}</span></span>
                    </div>
                    {ev.anomaly_score !== null && <p className="mt-1.5 text-[11px] text-muted">Isolation Forest anomaly percentile: <span className="font-mono text-paper">{(ev.anomaly_score * 100).toFixed(1)}%</span></p>}
                    <p className="mt-2.5 rounded-lg border border-electric/20 bg-electric/[0.06] px-3 py-2 text-xs leading-relaxed text-ice"><span className="font-semibold">Recommended action:</span> {ev.recommended_action}</p>
                    {ev.resolved_at && <p className="mt-2 text-[11px] text-muted">Closed {fmtDateTime(ev.resolved_at)}{ev.resolved_by ? ` by ${ev.resolved_by}` : ""}</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {ev.status !== "acknowledged" && ev.status !== "resolved" && (
                        <Button variant="secondary" size="sm" icon={Check} loading={busyId === ev.id} onClick={() => void updateStatus(ev.id, "acknowledged")}>Acknowledge</Button>
                      )}
                      {ev.status !== "resolved" && (
                        <Button size="sm" icon={Check} loading={busyId === ev.id} onClick={() => void updateStatus(ev.id, "resolved")}>Mark resolved</Button>
                      )}
                      {ev.status === "open" || ev.status === "acknowledged" ? (
                        <Button variant="ghost" size="sm" icon={X} loading={busyId === ev.id} onClick={() => void updateStatus(ev.id, "dismissed")}>Dismiss (false positive)</Button>
                      ) : (
                        <Button variant="ghost" size="sm" loading={busyId === ev.id} onClick={() => void updateStatus(ev.id, "open")}>Reopen</Button>
                      )}
                    </div>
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
