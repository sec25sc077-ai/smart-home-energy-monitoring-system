import { Activity, BrainCircuit, Clock, Filter, RefreshCw, ShieldAlert, WifiOff, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { SimpleBarChart } from "../../components/Charts";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import { Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Select, Spinner, StatCard } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtPower, titleCase, wastageTone } from "../../lib/format";
import type { WastageEventRow } from "../../lib/types";

interface WastageResponse {
  household: { id: number; name: string; is_demo: boolean };
  range: { label: string };
  open_count: number;
  wastage_over_time: { date: string; count: number; estimated_cost: number; estimated_kwh: number }[];
  events: WastageEventRow[];
  detection_note: string;
}

export default function ResidentWastagePage() {
  const [range, setRange] = useState<RangeState>({ range: "30d" });
  const [trigger, setTrigger] = useState("all");
  const [status, setStatus] = useState("all");
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<WastageResponse>("/analytics/wastage", params, [params.range, params.date_from, params.date_to]);
  const debouncedReload = useDebouncedReload(reload, 1500);
  useLiveUpdates((event) => {
    if (["wastage", "simulation"].includes(event.type)) debouncedReload();
  });

  const currency = "INR";
  const events = data?.events || [];
  const filtered = events.filter((ev) => (trigger === "all" || ev.trigger === trigger) && (status === "all" || ev.status === status));
  const totalCost = events.reduce((sum, ev) => sum + Number(ev.estimated_cost || 0), 0);
  const totalKwh = events.reduce((sum, ev) => sum + Number(ev.estimated_wasted_kwh || 0), 0);
  const ruleCount = events.filter((e) => e.trigger === "rule").length;
  const mlCount = events.filter((e) => e.trigger === "ml").length;
  const combinedCount = events.filter((e) => e.trigger === "combined").length;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Wastage Insights"
        subtitle="Electricity that was consumed when a room was considered unoccupied, or consumption that machine learning marked as abnormal. Each event explains why it was raised."
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)} disabled={loading}>{loading ? <Spinner size={14} /> : "Refresh"}</Button>}
      />

      <DateFilter value={range} onChange={setRange} />

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-64 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Open wastage events" value={data.open_count} icon={ShieldAlert} tone={data.open_count > 0 ? "crit" : "ok"} hint="Events still awaiting action" />
            <StatCard label={`Events · ${data.range.label}`} value={events.length} icon={Activity} tone="info" hint={`${ruleCount} rule · ${mlCount} ML anomaly · ${combinedCount} combined`} />
            <StatCard label="Estimated wasted energy" value={fmtKwh(totalKwh)} icon={Zap} tone="warn" hint="Estimated from event power × duration, not a measured loss" />
            <StatCard label="Estimated cost of waste" value={fmtMoney(totalCost, currency)} icon={BrainCircuit} tone="warn" hint="Estimate only — actual waste depends on how long the load would have run" />
          </div>

          <SectionCard title="Wastage events over time" subtitle="Number of events and estimated cost per day within the selected range." actions={data.household.is_demo && <DemoBadge />}>
            {data.wastage_over_time.length ? (
              <>
                <SimpleBarChart data={data.wastage_over_time} xKey="date" yKey="count" height={200} unit="events" name="Events" color="#EF4444" />
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  {data.wastage_over_time.map((d) => (
                    <div key={d.date} className="rounded-lg border border-ice/10 bg-void/40 px-3 py-2 text-xs">
                      <span className="text-muted">{d.date}</span> · <span className="font-semibold text-paper">{d.count} event(s)</span> · est. {fmtKwh(d.estimated_kwh)} · {fmtMoney(d.estimated_cost, currency)}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <EmptyState icon={ShieldAlert} title="No wastage events in this period" message="Good news — no rule-based or ML wastage events were recorded for this date range." />
            )}
          </SectionCard>

          <SectionCard
            title="Wastage event records"
            subtitle={data.detection_note}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Filter size={14} className="text-muted" />
                <Select value={trigger} onChange={(e) => setTrigger(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by trigger">
                  <option value="all">All triggers</option>
                  <option value="rule">Rule</option>
                  <option value="ml">ML anomaly</option>
                  <option value="combined">Combined</option>
                </Select>
                <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by status">
                  <option value="all">All statuses</option>
                  <option value="open">Open</option>
                  <option value="acknowledged">Acknowledged</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </Select>
              </div>
            }
          >
            {filtered.length === 0 ? (
              <EmptyState icon={ShieldAlert} title="No matching events" message="Try a wider date range or clear the filters." />
            ) : (
              <div className="space-y-3">
                {filtered.map((ev) => (
                  <div key={ev.id} className="rounded-xl border border-ice/10 bg-void/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-paper"><ShieldAlert size={15} className="text-crit" /> {ev.room_name}</span>
                        <Badge tone={ev.severity === "critical" || ev.severity === "high" ? "crit" : ev.severity === "medium" ? "warn" : "info"}>{titleCase(ev.severity)}</Badge>
                        <Badge tone={ev.status === "open" ? "crit" : ev.status === "resolved" ? "ok" : "muted"}>{titleCase(ev.status)}</Badge>
                        <Badge tone="muted">Trigger: {ev.trigger === "ml" ? "ML anomaly" : titleCase(ev.trigger)}</Badge>
                        {ev.is_demo && <DemoBadge />}
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted"><Clock size={12} /> {fmtDateTime(ev.detected_at)}</span>
                    </div>
                    <p className="mt-2.5 text-sm leading-relaxed text-paper/90">{ev.detection_reason}</p>
                    <div className="mt-2.5 grid gap-2 text-xs text-muted sm:grid-cols-2 lg:grid-cols-4">
                      <span>Power at detection: <span className="font-mono text-paper">{fmtPower(ev.power_w)}</span></span>
                      <span>Sustained for: <span className="font-mono text-paper">{Math.round(ev.duration_seconds)} s</span></span>
                      <span>Occupancy: <span className="text-paper">{titleCase(ev.occupancy_status)}</span></span>
                      <span>Estimated waste: <span className="font-mono text-paper">{fmtKwh(ev.estimated_wasted_kwh)}</span> · <span className="font-mono text-paper">{fmtMoney(ev.estimated_cost, currency)}</span></span>
                    </div>
                    {ev.anomaly_score !== null && <p className="mt-1.5 text-[11px] text-muted">Isolation Forest anomaly percentile: <span className="font-mono text-paper">{(ev.anomaly_score * 100).toFixed(1)}%</span> (how unusual this reading is against the training distribution — not a wastage probability).</p>}
                    <p className="mt-2.5 rounded-lg border border-electric/20 bg-electric/[0.06] px-3 py-2 text-xs leading-relaxed text-ice"><span className="font-semibold">Recommended action:</span> {ev.recommended_action}</p>
                    {ev.resolved_at && <p className="mt-2 text-[11px] text-muted">Closed {fmtDateTime(ev.resolved_at)}{ev.resolved_by ? ` by ${ev.resolved_by}` : ""}</p>}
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
