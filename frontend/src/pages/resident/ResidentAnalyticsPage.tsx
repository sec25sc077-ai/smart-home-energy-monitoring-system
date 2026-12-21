import { Activity, BarChart3, Download, FileText, Gauge, LineChart, PieChart, TrendingUp, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { EnergyAreaChart, PredictedActualChart, SimpleBarChart } from "../../components/Charts";
import DateFilter, { rangeParams, type RangeState } from "../../components/DateFilter";
import { Alert, AnimatedNumber, Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { useFetch } from "../../hooks/useApi";
import { downloadFile } from "../../lib/api";
import { fmtDateTime, fmtKwh, fmtMoney, fmtNum, fmtPower } from "../../lib/format";
import type { DailyPoint, ForecastHorizon, ForecastPayload } from "../../lib/types";

interface ConsumptionAnalytics {
  household: { id: number; name: string; is_demo: boolean };
  range: { label: string; date_from: string; date_to: string };
  currency: string;
  tariff_rate: number;
  summary: {
    total_kwh: number;
    total_cost: number;
    previous_total_kwh: number;
    change_pct: number | null;
    peak_power_w: number | null;
    peak_at: string | null;
    avg_daily_kwh: number;
    data_contains_demo: boolean;
  };
  consumption: {
    daily: DailyPoint[];
    weekly: { period: string; kwh: number }[];
    monthly: { period: string; kwh: number }[];
  };
  cost_trend: { date: string; cost: number }[];
  room_comparison: { room_id: number; room_name: string; kwh: number; cost: number; share_pct: number }[];
  individual_comparison: { resident_id: number; full_name: string; kwh: number; cost: number; has_account: boolean }[];
  attribution_breakdown: { individual_kwh: number; shared_kwh: number; unassigned_kwh: number };
  distribution: { name: string; kwh: number }[];
}

interface PredictionsResponse {
  currency: string;
  history: DailyPoint[];
  forecast: { date: string; predicted_kwh: number; predicted_cost: number }[];
  forecast_daily: ForecastHorizon | null;
  forecast_monthly: ForecastHorizon | null;
  disclosure: string;
  predictions: ForecastPayload;
}

export default function ResidentAnalyticsPage() {
  const [range, setRange] = useState<RangeState>({ range: "30d" });
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const params = useMemo(() => rangeParams(range), [range]);
  const { data, loading, error, reload } = useFetch<ConsumptionAnalytics>("/analytics/consumption", params, [params.range, params.date_from, params.date_to]);
  const { data: pred } = useFetch<PredictionsResponse>("/analytics/predictions", undefined, [params.range]);

  const currency = data?.currency || "INR";

  const exportReport = async (format: "csv" | "pdf") => {
    setDownloadError(null);
    setDownloading(format);
    try {
      await downloadFile("/resident/reports", { format, ...params }, `energy-report.${format}`);
    } catch (err) {
      setDownloadError((err as Error).message || "Could not download the report.");
    } finally {
      setDownloading(null);
    }
  };

  const combined = useMemo(() => {
    if (!pred) return [];
    const rows: { date: string; actual: number | null; predicted: number | null }[] = pred.history.map((h) => ({ date: h.date, actual: h.kwh, predicted: null }));
    pred.forecast.forEach((f) => rows.push({ date: f.date, actual: null, predicted: f.predicted_kwh }));
    return rows;
  }, [pred]);

  const peakTone = "warn" as const;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Analytics & Reports"
        subtitle="Visual analytics for your household: daily, weekly and monthly consumption, room and resident comparisons, predicted versus actual use, wastage trends and cost."
        actions={
          <>
            {loading && data && <Spinner />}
            <Button variant="secondary" size="sm" icon={Download} loading={downloading === "csv"} onClick={() => void exportReport("csv")}>CSV</Button>
            <Button variant="secondary" size="sm" icon={FileText} loading={downloading === "pdf"} onClick={() => void exportReport("pdf")}>PDF</Button>
          </>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <DateFilter value={range} onChange={setRange} />
        {data?.summary.data_contains_demo && <DemoBadge />}
      </div>

      {downloadError && <Alert tone="crit" title="Report download failed">{downloadError}</Alert>}

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div>
          <div className="skeleton h-80 w-full" />
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label={`Total consumption · ${data.range.label}`} value={<AnimatedNumber value={data.summary.total_kwh} format={(n) => fmtKwh(n)} />} icon={Activity} tone="info" hint={`Previous period: ${fmtKwh(data.summary.previous_total_kwh)}${data.summary.change_pct !== null ? ` (${data.summary.change_pct > 0 ? "+" : ""}${fmtNum(data.summary.change_pct, 1)}%)` : ""}`} />
            <StatCard label="Estimated cost for period" value={<AnimatedNumber value={data.summary.total_cost} format={(n) => fmtMoney(n, currency)} />} icon={Wallet} tone="warn" hint={`At ${fmtMoney(data.tariff_rate, currency)} per kWh`} />
            <StatCard label="Average daily consumption" value={<AnimatedNumber value={data.summary.avg_daily_kwh} format={(n) => fmtKwh(n)} />} icon={TrendingUp} tone="cyan" hint={`Over ${data.range.label.toLowerCase()}`} />
            <StatCard label="Peak recorded power" value={data.summary.peak_power_w !== null ? fmtPower(data.summary.peak_power_w) : "—"} icon={Gauge} tone={peakTone} hint={data.summary.peak_at ? `Highest room reading at ${fmtDateTime(data.summary.peak_at)}` : "No readings in this period"} />
          </div>

          <SectionCard title={`Daily consumption — ${data.range.label}`} subtitle="Room-level energy per day. The line is drawn from stored readings only.">
            <EnergyAreaChart data={data.consumption.daily} xKey="date" yKey="kwh" height={270} unit="kWh" name="Daily consumption" />
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Weekly consumption" subtitle="Energy grouped by ISO week within the selected range.">
              {data.consumption.weekly.length ? <SimpleBarChart data={data.consumption.weekly} xKey="period" yKey="kwh" height={220} unit="kWh" name="Weekly energy" color="#1677FF" /> : <EmptyState icon={BarChart3} title="No weekly data" message="Select a longer date range to see weekly totals." />}
            </SectionCard>
            <SectionCard title="Monthly consumption" subtitle="Energy grouped by calendar month within the selected range.">
              {data.consumption.monthly.length ? <SimpleBarChart data={data.consumption.monthly} xKey="period" yKey="kwh" height={220} unit="kWh" name="Monthly energy" color="#00CFFF" /> : <EmptyState icon={BarChart3} title="No monthly data" message="Select a longer date range to see monthly totals." />}
            </SectionCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Room-wise energy comparison" subtitle={`Total kWh per room for ${data.range.label.toLowerCase()}.`}>
              {data.room_comparison.length ? (
                <>
                  <SimpleBarChart data={data.room_comparison} xKey="room_name" yKey="kwh" height={220} unit="kWh" name="Room energy" color="#1677FF" />
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
                    {data.room_comparison.map((r) => <span key={r.room_id}>{r.room_name}: <span className="font-mono text-paper">{fmtNum(r.share_pct, 1)}%</span></span>)}
                  </div>
                </>
              ) : <EmptyState icon={BarChart3} title="No room data" message="No room-level readings were stored for this period." />}
            </SectionCard>
            <SectionCard title="Individual-associated energy comparison" subtitle="Attributed energy per resident (individual use + equal share of shared rooms).">
              {data.individual_comparison.length ? (
                <>
                  <SimpleBarChart data={data.individual_comparison} xKey="full_name" yKey="kwh" height={220} unit="kWh" name="Attributed energy" color="#00CFFF" />
                  <div className="table-wrap mt-3">
                    <table className="table-base min-w-[360px]">
                      <thead><tr><th>Resident</th><th className="text-right">Attributed energy</th><th className="text-right">Cost</th></tr></thead>
                      <tbody>
                        {data.individual_comparison.map((r) => (
                          <tr key={r.resident_id}><td className="font-medium text-paper">{r.full_name}{r.has_account ? "" : " (profile only)"}</td><td className="text-right font-mono text-xs">{fmtKwh(r.kwh)}</td><td className="text-right font-mono text-xs">{fmtMoney(r.cost, currency)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : <EmptyState icon={BarChart3} title="No residents" message="No resident profiles exist for this household yet." />}
            </SectionCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Household consumption distribution" subtitle="Share of room-level consumption by room, plus the unassigned / shared remainder.">
              {data.distribution.length ? <SimpleBarChart data={data.distribution} xKey="name" yKey="kwh" height={230} unit="kWh" name="Energy" color="#73BFFF" /> : <EmptyState icon={PieChart} title="No distribution data" message="No consumption recorded in this period." />}
              <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-lg border border-electric/20 bg-electric/[0.06] py-2"><p className="text-muted">Individual</p><p className="mt-0.5 font-mono text-xs text-paper">{fmtKwh(data.attribution_breakdown.individual_kwh)}</p></div>
                <div className="rounded-lg border border-cyan/20 bg-cyan/[0.05] py-2"><p className="text-muted">Shared</p><p className="mt-0.5 font-mono text-xs text-paper">{fmtKwh(data.attribution_breakdown.shared_kwh)}</p></div>
                <div className="rounded-lg border border-ice/10 bg-void/40 py-2"><p className="text-muted">Unassigned</p><p className="mt-0.5 font-mono text-xs text-paper">{fmtKwh(data.attribution_breakdown.unassigned_kwh)}</p></div>
              </div>
            </SectionCard>

            <SectionCard title="Estimated electricity cost trend" subtitle="Daily estimated cost (energy × tariff) for the selected period.">
              <EnergyAreaChart data={data.cost_trend} xKey="date" yKey="cost" height={230} unit="" color="#F59E0B" name="Estimated cost" formatter={(v) => fmtMoney(v, currency)} />
            </SectionCard>
          </div>

          <SectionCard
            title={<span className="inline-flex items-center gap-2"><LineChart size={16} className="text-cyan" /> Predicted vs actual consumption</span>}
            subtitle={pred?.disclosure}
            actions={pred?.forecast_daily && <Badge tone={pred.forecast_daily.method === "xgboost" ? "cyan" : "muted"}>{pred.forecast_daily.method === "xgboost" ? "XGBoost model" : "Mean baseline"}</Badge>}
          >
            {!pred ? (
              <div className="skeleton h-64 w-full" />
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-4 text-[11px] text-muted">
                  <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-electric" /> Actual (last 14 days)</span>
                  <span className="inline-flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-cyan" /> Predicted (next 7 days)</span>
                </div>
                {combined.length ? <PredictedActualChart data={combined} height={250} /> : <p className="py-8 text-center text-sm text-muted">No history or forecast available yet.</p>}
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {[pred.forecast_daily, pred.forecast_monthly].filter(Boolean).map((item, idx) => {
                    const f = item as ForecastHorizon;
                    return (
                      <div key={idx} className="rounded-xl border border-ice/10 bg-void/40 p-3.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold uppercase tracking-wider text-muted">{f.horizon === "daily" ? "Next-day forecast" : "Next-30-day forecast"}</span>
                          <span className="font-mono text-[10px] text-muted">for {f.target_date}</span>
                        </div>
                        <p className="mt-1.5 font-display text-xl font-semibold text-paper">{fmtKwh(f.predicted_kwh)} <span className="text-sm font-normal text-muted">≈ {fmtMoney(f.predicted_cost, currency)}</span></p>
                        {f.lower_kwh !== null && f.upper_kwh !== null && <p className="mt-1 text-muted">Range: {fmtKwh(f.lower_kwh)} – {fmtKwh(f.upper_kwh)}</p>}
                        <p className="mt-1.5 text-muted">
                          {f.method === "xgboost"
                            ? <>Holdout metrics — MAE {f.mae !== null ? fmtNum(f.mae, 2) : "—"} kWh · RMSE {f.rmse !== null ? fmtNum(f.rmse, 2) : "—"} · MAPE {f.mape_pct !== null ? `${fmtNum(f.mape_pct, 1)}%` : "—"} · model <span className="font-mono text-ice">{f.model_version}</span></>
                            : "Mean baseline forecast (less than 21 days of history). No XGBoost accuracy is claimed for this forecast."}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <Alert tone="muted" className="mt-3">Forecasts and savings are estimates based on historical readings and occupancy patterns. They are not guarantees of future consumption or bills.</Alert>
              </>
            )}
          </SectionCard>

          <SectionCard title="Export reports" subtitle="Downloads include the selected date range and are recorded in the audit log.">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={Download} loading={downloading === "csv"} onClick={() => void exportReport("csv")}>Download CSV report</Button>
              <Button variant="secondary" icon={FileText} loading={downloading === "pdf"} onClick={() => void exportReport("pdf")}>Download PDF report</Button>
            </div>
          </SectionCard>
        </>
      )}
    </div>
  );
}
