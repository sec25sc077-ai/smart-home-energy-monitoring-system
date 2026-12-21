import { Activity, ArrowRightLeft, Building2, Download, FileText, Gauge, Home, RefreshCw, Users, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { EnergyAreaChart, SimpleBarChart } from "../../components/Charts";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import { Alert, Badge, Button, DemoBadge, ErrorState, Meter, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { downloadFile } from "../../lib/api";
import { fmtDateTime, fmtKwh, fmtMoney, fmtNum, fmtPower } from "../../lib/format";
import type { DailyPoint, ForecastPayload } from "../../lib/types";

interface HouseholdEnergy {
  household: { id: number; name: string; address: string; is_demo: boolean; created_at: string };
  range: { label: string; date_from: string; date_to: string };
  tariff_rate: number;
  currency: string;
  monthly_budget: number;
  main_meter_kwh: number;
  rooms_total_kwh: number;
  difference_kwh: number;
  difference_pct: number | null;
  difference_note: string;
  individual_attributed_kwh: number;
  shared_attributed_kwh: number;
  unassigned_kwh: number;
  attributed_kwh: number;
  period_cost: number;
  main_period_cost: number;
  month_kwh: number;
  month_main_kwh: number;
  month_cost: number;
  estimated_bill: number;
  forecast: ForecastPayload;
  room_breakdown: { room_id: number; room_name: string; kwh: number; cost: number; share_pct: number }[];
  series: DailyPoint[];
  current: { household_power_w: number; main_power_w: number | null; rooms_power_w: number; main_available: boolean; voltage: number; last_reading_at: string | null; rooms_reported: number };
  last_sync_at: string | null;
  is_demo_data: boolean;
  measurement_sources: { source: string; label: string }[];
}

export default function HouseholdPage() {
  const [range, setRange] = useState<RangeState>({ range: "30d" });
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<HouseholdEnergy>("/household/energy", params, [params.range, params.date_from, params.date_to]);
  const debouncedReload = useDebouncedReload(reload, 1600);
  useLiveUpdates((event) => {
    if (["sim_tick", "reading", "wastage", "simulation", "device_status"].includes(event.type)) debouncedReload();
  });

  const currency = data?.currency || "INR";

  const exportReport = async (format: "csv" | "pdf") => {
    setDownloadError(null);
    setDownloading(format);
    try {
      await downloadFile("/household/reports", { format, ...params }, `household-energy-report.${format}`);
    } catch (err) {
      setDownloadError((err as Error).message || "Could not download the report.");
    } finally {
      setDownloading(null);
    }
  };

  const individualShare = data && data.rooms_total_kwh > 0 ? (data.individual_attributed_kwh / data.rooms_total_kwh) * 100 : 0;
  const sharedShare = data && data.rooms_total_kwh > 0 ? (data.shared_attributed_kwh / data.rooms_total_kwh) * 100 : 0;
  const unassignedShare = Math.max(100 - individualShare - sharedShare, 0);
  const forecast = data?.forecast;
  const budgetPct = data && data.monthly_budget > 0 ? (data.estimated_bill / data.monthly_budget) * 100 : 0;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Household Energy Monitoring"
        subtitle="The complete household energy profile: main EB meter, sum of room-level monitors, the difference between them, and how energy is attributed to residents."
        actions={
          <>
            {loading && data && <Spinner />}
            <Button variant="secondary" size="sm" icon={Download} loading={downloading === "csv"} onClick={() => void exportReport("csv")}>Export CSV</Button>
            <Button variant="secondary" size="sm" icon={FileText} loading={downloading === "pdf"} onClick={() => void exportReport("pdf")}>Export PDF</Button>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
          </>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <DateFilter value={range} onChange={setRange} />
        {data && (
          <p className="text-[11px] text-muted">
            Last successful sync: <span className="font-medium text-paper/90">{fmtDateTime(data.last_sync_at)}</span> · Tariff {fmtMoney(data.tariff_rate, currency)}/kWh
          </p>
        )}
      </div>

      {downloadError && <Alert tone="crit" title="Report download failed">{downloadError}</Alert>}

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div>
          <div className="skeleton h-72 w-full" />
        </>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Main EB meter"
              value={fmtKwh(data.main_meter_kwh)}
              icon={Gauge}
              tone="cyan"
              hint={`${fmtMoney(data.main_period_cost, currency)} for ${data.range.label.toLowerCase()} · live ${fmtPower(data.current.main_power_w)}${data.current.main_available ? "" : " (no main meter reading in last 150s)"}`}
            />
            <StatCard
              label="Sum of room monitors"
              value={fmtKwh(data.rooms_total_kwh)}
              icon={Home}
              tone="info"
              hint={`${fmtMoney(data.period_cost, currency)} for ${data.range.label.toLowerCase()} · live ${fmtPower(data.current.rooms_power_w)} from ${data.current.rooms_reported} room(s)`}
            />
            <StatCard
              label="Main meter − room sum"
              value={data.main_meter_kwh > 0 ? fmtKwh(data.difference_kwh) : "No main data"}
              icon={ArrowRightLeft}
              tone={data.difference_kwh > 0 ? "warn" : "ok"}
              hint={data.difference_pct !== null ? `${fmtNum(data.difference_pct, 1)}% of main meter. Shown openly, not hidden.` : "Connect a main meter node to see the comparison."}
            />
            <StatCard
              label="Estimated bill this month"
              value={fmtMoney(data.estimated_bill, currency)}
              icon={Wallet}
              tone={budgetPct > 100 ? "crit" : budgetPct > 80 ? "warn" : "ok"}
              hint={
                <span className="block">
                  <span className="mb-1 flex justify-between gap-2"><span>{fmtKwh(data.month_kwh)} used{data.monthly_budget > 0 ? ` · budget ${fmtMoney(data.monthly_budget, currency)}` : ""}</span>{data.monthly_budget > 0 && <span>{fmtNum(budgetPct, 0)}%</span>}</span>
                  {data.monthly_budget > 0 && <Meter value={data.estimated_bill} max={data.monthly_budget} tone={budgetPct > 100 ? "crit" : budgetPct > 80 ? "warn" : "ok"} />}
                </span>
              }
            />
          </div>

          {/* Main vs rooms comparison */}
          <SectionCard
            title="Main meter vs sum of rooms"
            subtitle="Both measurements are compared over the selected period. Any gap is displayed with its size."
            actions={data.is_demo_data && <DemoBadge />}
          >
            <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
              <div>
                <EnergyAreaChart data={data.series} xKey="date" yKey="kwh" height={250} unit="kWh" name="Rooms total" color="#1677FF" />
                <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-muted">
                  <span>Rooms total: <span className="font-mono font-semibold text-paper">{fmtKwh(data.rooms_total_kwh)}</span></span>
                  <span>Main meter: <span className="font-mono font-semibold text-paper">{fmtKwh(data.main_meter_kwh)}</span></span>
                </div>
              </div>
              <div className="space-y-3">
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
                  <p className="text-xs font-semibold text-paper">Measurement comparison</p>
                  <div className="mt-3 space-y-2.5">
                    <div>
                      <div className="mb-1 flex justify-between text-xs"><span className="text-muted">Main EB meter</span><span className="font-mono text-paper">{fmtKwh(data.main_meter_kwh)}</span></div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-ice/10"><div className="h-full rounded-full bg-gradient-to-r from-cyan to-ice" style={{ width: `${data.main_meter_kwh > 0 ? Math.min((data.main_meter_kwh / Math.max(data.main_meter_kwh, data.rooms_total_kwh)) * 100, 100) : 0}%` }} /></div>
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-xs"><span className="text-muted">Sum of room monitors</span><span className="font-mono text-paper">{fmtKwh(data.rooms_total_kwh)}</span></div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-ice/10"><div className="h-full rounded-full bg-gradient-to-r from-electric to-cyan" style={{ width: `${Math.min((data.rooms_total_kwh / Math.max(data.main_meter_kwh, data.rooms_total_kwh, 0.0001)) * 100, 100)}%` }} /></div>
                    </div>
                    <div className="border-t border-ice/10 pt-2.5 text-xs">
                      <div className="flex justify-between"><span className="text-muted">Difference</span><span className={`font-mono font-semibold ${data.difference_kwh > 0 ? "text-warn" : "text-ok"}`}>{data.main_meter_kwh > 0 ? `${fmtKwh(data.difference_kwh)}${data.difference_pct !== null ? ` (${fmtNum(data.difference_pct, 1)}%)` : ""}` : "Not available"}</span></div>
                    </div>
                  </div>
                </div>
                <Alert tone="info">{data.difference_note}</Alert>
              </div>
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
            <SectionCard title="Room-wise consumption breakdown" subtitle={`Energy per room for ${data.range.label.toLowerCase()} with cost and share of the room total.`}>
              {data.room_breakdown.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted">No room-level readings in this period.</p>
              ) : (
                <>
                  <SimpleBarChart data={data.room_breakdown} xKey="room_name" yKey="kwh" height={220} unit="kWh" name="Energy" color="#1677FF" />
                  <div className="table-wrap mt-3">
                    <table className="table-base min-w-[460px]">
                      <thead><tr><th>Room</th><th className="text-right">Energy</th><th className="text-right">Cost</th><th className="text-right">Share</th></tr></thead>
                      <tbody>
                        {data.room_breakdown.map((row) => (
                          <tr key={row.room_id}>
                            <td className="font-medium text-paper">{row.room_name}</td>
                            <td className="text-right font-mono text-xs">{fmtKwh(row.kwh)}</td>
                            <td className="text-right font-mono text-xs">{fmtMoney(row.cost, currency)}</td>
                            <td className="text-right font-mono text-xs text-cyan">{fmtNum(row.share_pct, 1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </SectionCard>

            <div className="space-y-4">
              <SectionCard title="Who is the energy attributed to?" subtitle="Individual, equally shared, and unassigned consumption for the selected period.">
                <div className="mb-3 flex h-4 overflow-hidden rounded-full bg-ice/10">
                  <div className="bg-gradient-to-r from-electric to-cyan" style={{ width: `${individualShare}%` }} title="Individual" />
                  <div className="bg-cyan/45" style={{ width: `${sharedShare}%` }} title="Shared" />
                  <div className="flex-1 bg-ice/15" title="Unassigned" />
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-electric/25 bg-electric/[0.07] px-3 py-2.5">
                    <span className="inline-flex items-center gap-2 text-paper"><Users size={15} className="text-cyan" /> Individual use</span>
                    <span className="text-right"><span className="block font-mono text-sm font-semibold text-paper">{fmtKwh(data.individual_attributed_kwh)}</span><span className="text-[11px] text-muted">{fmtNum(individualShare, 1)}% of rooms</span></span>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-cyan/20 bg-cyan/[0.05] px-3 py-2.5">
                    <span className="inline-flex items-center gap-2 text-paper"><Users size={15} className="text-cyan" /> Shared (equally split)</span>
                    <span className="text-right"><span className="block font-mono text-sm font-semibold text-paper">{fmtKwh(data.shared_attributed_kwh)}</span><span className="text-[11px] text-muted">{fmtNum(sharedShare, 1)}% of rooms</span></span>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-ice/10 bg-void/40 px-3 py-2.5">
                    <span className="inline-flex items-center gap-2 text-paper"><Activity size={15} className="text-muted" /> Unassigned (nobody identified)</span>
                    <span className="text-right"><span className="block font-mono text-sm font-semibold text-paper">{fmtKwh(data.unassigned_kwh)}</span><span className="text-[11px] text-muted">{fmtNum(unassignedShare, 1)}% of rooms</span></span>
                  </div>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-muted">Shared energy is divided equally between all residents identified in the room by BLE. Unassigned energy is never allocated to a resident.</p>
              </SectionCard>

              <SectionCard title="Bill forecast" subtitle={forecast?.disclosure}>
                {forecast ? (
                  <div className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between rounded-xl border border-ice/10 bg-void/40 px-3 py-2.5">
                      <span className="text-muted">Next day</span>
                      <span className="text-right"><span className="block font-mono font-semibold text-paper">{forecast.daily ? fmtKwh(forecast.daily.predicted_kwh) : "—"}</span><span className="text-[11px] text-muted">{forecast.daily ? `≈ ${fmtMoney(forecast.daily.predicted_cost, currency)}` : ""}</span></span>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-ice/10 bg-void/40 px-3 py-2.5">
                      <span className="text-muted">Next 30 days</span>
                      <span className="text-right"><span className="block font-mono font-semibold text-paper">{forecast.monthly ? fmtKwh(forecast.monthly.predicted_kwh) : "—"}</span><span className="text-[11px] text-muted">{forecast.monthly ? `≈ ${fmtMoney(forecast.monthly.predicted_cost, currency)}` : ""}</span></span>
                    </div>
                    {forecast.daily && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Badge tone={forecast.daily.method === "xgboost" ? "cyan" : "muted"}>{forecast.daily.method === "xgboost" ? "XGBoost" : "Mean baseline"}</Badge>
                        {forecast.daily.method === "xgboost" && forecast.daily.mae !== null && <Badge tone="muted">MAE {fmtNum(forecast.daily.mae, 2)} kWh</Badge>}
                        {forecast.daily.method === "xgboost" && forecast.daily.mape_pct !== null && <Badge tone="muted">MAPE {fmtNum(forecast.daily.mape_pct, 1)}%</Badge>}
                      </div>
                    )}
                    {data.monthly_budget > 0 && forecast.monthly && forecast.monthly.predicted_cost > data.monthly_budget && (
                      <Alert tone="warn" title="Forecast exceeds your budget">The next-30-day forecast of {fmtMoney(forecast.monthly.predicted_cost, currency)} is above your monthly budget of {fmtMoney(data.monthly_budget, currency)}.</Alert>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted">No forecast available yet.</p>
                )}
              </SectionCard>
            </div>
          </div>

          <SectionCard title="Household details & data sources">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">Household</p><p className="mt-1 font-semibold text-paper">{data.household.name}</p><p className="mt-0.5 text-xs text-muted">{data.household.address}</p></div>
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">Current load</p><p className="mt-1 font-semibold text-paper">{fmtPower(data.current.household_power_w)}</p><p className="mt-0.5 text-xs text-muted">{data.current.main_available ? "Main meter reading" : "Sum of room meters"} · {data.current.voltage} V</p></div>
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">Month to date</p><p className="mt-1 font-semibold text-paper">{fmtKwh(data.month_kwh)}</p><p className="mt-0.5 text-xs text-muted">{fmtMoney(data.month_cost, currency)} at current tariff</p></div>
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">Data sources</p><p className="mt-1 flex flex-wrap gap-1.5">{data.measurement_sources.map((s) => <Badge key={s.source} tone={s.source === "simulation" ? "cyan" : "ok"}>{s.label}</Badge>)}</p><p className="mt-1 text-xs text-muted">{data.is_demo_data ? "This household includes DEMO DATA rows from simulation mode." : "Readings come from connected hardware."}</p></div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon={Download} loading={downloading === "csv"} onClick={() => void exportReport("csv")}>Download CSV report</Button>
              <Button variant="secondary" size="sm" icon={FileText} loading={downloading === "pdf"} onClick={() => void exportReport("pdf")}>Download PDF report</Button>
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted"><Building2 size={13} /> Reports cover {data.range.label.toLowerCase()} and are logged in the audit trail.</span>
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
