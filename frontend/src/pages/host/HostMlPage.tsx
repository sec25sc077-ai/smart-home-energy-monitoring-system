import { BrainCircuit, FlaskConical, RefreshCw, ShieldAlert, TrendingUp } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, ErrorState, PageHeader, SectionCard, Spinner, StatCard } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtNum, titleCase } from "../../lib/format";
import type { ForecastPayload } from "../../lib/types";

interface ModelVersionRow {
  id: number; name: string; version: string; model_type: string; trained_at: string; rows: number;
  training_source: string; metrics: Record<string, unknown> | null; params: Record<string, unknown> | null; is_active: boolean;
}

interface HostAnalytics {
  anomaly_model: Record<string, unknown> | null;
  model_versions: ModelVersionRow[];
  trigger_counts: Record<string, number>;
  households: {
    household_id: number; household_name: string; is_demo: boolean; month_kwh: number; month_cost: number; currency: string;
    forecast: ForecastPayload; wastage_events_7d: number; wastage_cost_7d: number; active_recommendations: number;
  }[];
  notes: string[];
}

export default function HostMlPage() {
  const { data, loading, error, reload } = useFetch<HostAnalytics>("/host/analytics");
  const [retraining, setRetraining] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [retrainError, setRetrainError] = useState<string | null>(null);

  const retrain = async () => {
    setFeedback(null); setRetrainError(null); setRetraining(true);
    try {
      const res = await api<{ message: string; anomaly_model: Record<string, unknown>; forecasts: unknown[] }>("/host/analytics/retrain", { method: "POST" });
      setFeedback(`${res.message} Isolation Forest trained on ${String(res.anomaly_model?.rows ?? "—")} rows; ${res.forecasts.length} household forecast(s) refreshed.`);
      await reload(true);
    } catch (err) {
      setRetrainError((err as ApiError).detail || "Retraining failed.");
    } finally {
      setRetraining(false);
    }
  };

  const anomaly = data?.anomaly_model || null;
  const anomalyTrained = Boolean(anomaly && "trained_at" in anomaly && anomaly.trained_at);
  const triggers = data?.trigger_counts || {};
  const totalEvents = Object.values(triggers).reduce((a, b) => a + b, 0);

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Machine Learning Analytics"
        subtitle="Isolation Forest anomaly detection, XGBoost energy forecasting, and the honest metrics behind them. Nothing here is a fabricated accuracy figure."
        actions={
          <>
            {loading && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
            <Button size="sm" icon={FlaskConical} loading={retraining} onClick={() => void retrain()}>{retraining ? "Retraining…" : "Retrain models"}</Button>
          </>
        }
      />

      {feedback && <Alert tone="ok" title="Models retrained">{feedback}</Alert>}
      {retrainError && <Alert tone="crit" title="Retraining failed">{retrainError}</Alert>}

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-3">{[...Array(3)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-64 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Isolation Forest model" value={anomalyTrained ? "Trained" : "Not trained"} icon={BrainCircuit} tone={anomalyTrained ? "ok" : "warn"} hint={anomalyTrained ? `Trained ${fmtDateTime(String(anomaly?.trained_at || ""))}` : "Run a retrain to fit the model on stored readings"} />
            <StatCard label="Model versions recorded" value={data.model_versions.length} icon={FlaskConical} tone="info" hint="Each training run creates an audit record" />
            <StatCard label="Wastage events by trigger" value={totalEvents} icon={ShieldAlert} tone="warn" hint={`Rule ${triggers.rule || 0} · ML ${triggers.ml || 0} · Combined ${triggers.combined || 0}`} />
            <StatCard label="Households with forecasts" value={data.households.filter((h) => h.forecast.daily || h.forecast.monthly).length} icon={TrendingUp} tone="cyan" hint={`of ${data.households.length} household(s)`} />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1fr_1.2fr]">
            <SectionCard title="Isolation Forest — anomaly detection" subtitle="Detects unusual consumption patterns (sudden spikes, abnormal night-time usage, unexpected room usage) as an anomaly percentile against its training distribution.">
              {anomaly && Object.keys(anomaly).length ? (
                <div className="space-y-1.5 text-xs">
                  {Object.entries(anomaly).map(([key, value]) => (
                    <div key={key} className="flex items-start justify-between gap-3 rounded-lg border border-ice/10 bg-void/40 px-3 py-2">
                      <span className="text-muted">{titleCase(key)}</span>
                      <span className="max-w-[60%] break-words text-right font-medium text-paper">{typeof value === "object" && value !== null ? JSON.stringify(value) : typeof value === "boolean" ? (value ? "Yes" : "No") : typeof value === "number" ? fmtNum(value, 4) : String(value ?? "—")}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-ice/15 px-4 py-6 text-center text-sm text-muted">No anomaly model metadata yet. Click “Retrain models” to train Isolation Forest on stored energy readings.</p>
              )}
              <Alert tone="info" className="mt-3">An Isolation Forest score is an anomaly percentile, not a probability that wastage occurred. Rule-based checks remain the primary wastage detector; ML adds unusual-pattern events.</Alert>
            </SectionCard>

            <SectionCard title="Wastage detection mix" subtitle="How wastage events were triggered across all households.">
              <div className="grid grid-cols-3 gap-3">
                {[
                  { key: "rule", label: "Rule-based", desc: "Unoccupied room above threshold for the configured duration." },
                  { key: "ml", label: "ML anomaly", desc: "Isolation Forest flagged the reading as unusual." },
                  { key: "combined", label: "Combined", desc: "Rule and ML anomaly on the same reading." },
                ].map((item) => (
                  <div key={item.key} className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted">{item.label}</p>
                    <p className="mt-1 font-display text-2xl font-semibold text-paper">{triggers[item.key] || 0}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">{item.desc}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-2">
                {data.notes.map((note, i) => (
                  <p key={i} className="flex items-start gap-2 text-xs leading-relaxed text-muted"><span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan" /> {note}</p>
                ))}
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Forecast by household (XGBoost)" subtitle="Predicted daily and next-30-day energy and cost, with holdout error metrics where the XGBoost model was used.">
            <div className="table-wrap">
              <table className="table-base min-w-[1100px]">
                <thead><tr><th>Household</th><th className="text-right">Month to date</th><th>Next-day forecast</th><th>Next-30-day forecast</th><th className="text-right">Wastage 7d</th><th className="text-right">Active tips</th></tr></thead>
                <tbody>
                  {data.households.map((h) => {
                    const d = h.forecast.daily;
                    const m = h.forecast.monthly;
                    return (
                      <tr key={h.household_id}>
                        <td><p className="font-medium text-paper">{h.household_name}</p><span className="text-[11px] text-muted">#{h.household_id}</span></td>
                        <td className="text-right font-mono text-xs">{fmtKwh(h.month_kwh)}<span className="block text-[10px] text-muted">{fmtMoney(h.month_cost, h.currency)}</span></td>
                        <td className="text-xs">
                          {d ? (
                            <>
                              <span className="font-mono font-semibold text-paper">{fmtKwh(d.predicted_kwh)}</span> <span className="text-muted">≈ {fmtMoney(d.predicted_cost, h.currency)}</span>
                              <div className="mt-1 flex flex-wrap gap-1">
                                <Badge tone={d.method === "xgboost" ? "cyan" : "muted"}>{d.method === "xgboost" ? "XGBoost" : "Mean baseline"}</Badge>
                                {d.method === "xgboost" && d.mae !== null && <Badge tone="muted">MAE {fmtNum(d.mae, 2)}</Badge>}
                                {d.method === "xgboost" && d.mape_pct !== null && <Badge tone="muted">MAPE {fmtNum(d.mape_pct, 1)}%</Badge>}
                              </div>
                              <span className="mt-1 block font-mono text-[10px] text-muted">{d.model_version}</span>
                            </>
                          ) : <span className="text-muted">No forecast</span>}
                        </td>
                        <td className="text-xs">
                          {m ? (
                            <>
                              <span className="font-mono font-semibold text-paper">{fmtKwh(m.predicted_kwh)}</span> <span className="text-muted">≈ {fmtMoney(m.predicted_cost, h.currency)}</span>
                              <div className="mt-1 flex flex-wrap gap-1">
                                <Badge tone={m.method === "xgboost" ? "cyan" : "muted"}>{m.method === "xgboost" ? "XGBoost" : "Mean baseline"}</Badge>
                                {m.method === "xgboost" && m.mae !== null && <Badge tone="muted">MAE {fmtNum(m.mae, 2)}</Badge>}
                                {m.method === "xgboost" && m.rmse !== null && <Badge tone="muted">RMSE {fmtNum(m.rmse, 2)}</Badge>}
                              </div>
                            </>
                          ) : <span className="text-muted">No forecast</span>}
                        </td>
                        <td className="text-right text-xs"><span className={h.wastage_events_7d > 0 ? "text-crit" : "text-muted"}>{h.wastage_events_7d} event(s)</span><span className="block text-[10px] text-muted">est. {fmtMoney(h.wastage_cost_7d, h.currency)}</span></td>
                        <td className="text-right font-mono text-xs">{h.active_recommendations}</td>
                      </tr>
                    );
                  })}
                  {data.households.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-sm text-muted">No households yet.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">{data.households[0]?.forecast.disclosure || "Forecasts are estimates based on historical data."} XGBoost needs at least 21 days of daily history per household; otherwise a mean baseline is reported and no XGBoost accuracy is claimed.</p>
          </SectionCard>

          <SectionCard title="Model version history" subtitle="Every training run is recorded with its data source, row count, parameters and metrics.">
            {data.model_versions.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">No model versions recorded yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table-base min-w-[980px]">
                  <thead><tr><th>Model</th><th>Version</th><th>Type</th><th>Trained</th><th className="text-right">Rows</th><th>Training source</th><th>Metrics</th><th>Params</th></tr></thead>
                  <tbody>
                    {data.model_versions.map((m) => (
                      <tr key={m.id}>
                        <td className="font-medium text-paper">{m.name}{m.is_active && <span className="ml-2"><Badge tone="ok">Active</Badge></span>}</td>
                        <td className="font-mono text-xs text-ice">{m.version}</td>
                        <td className="text-xs">{titleCase(m.model_type)}</td>
                        <td className="whitespace-nowrap text-xs text-muted">{fmtDateTime(m.trained_at)}</td>
                        <td className="text-right font-mono text-xs">{m.rows}</td>
                        <td className="text-xs">{titleCase(m.training_source)}</td>
                        <td className="max-w-[260px] break-words font-mono text-[10px] text-muted">{m.metrics ? JSON.stringify(m.metrics) : "—"}</td>
                        <td className="max-w-[220px] break-words font-mono text-[10px] text-muted">{m.params ? JSON.stringify(m.params) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
