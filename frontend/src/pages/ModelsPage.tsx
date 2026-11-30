import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, Cpu, Database, FlaskConical, Loader2, RefreshCw, Sparkles } from "lucide-react";
import clsx from "clsx";
import { Button, ErrorNote, Panel, ScoreMeter, Spinner } from "../components/ui";
import { api, ENDPOINTS } from "../lib/api";
import { compactNumber, pct } from "../lib/format";
import { useAuth } from "../context/AuthContext";
import type { ModelMetadata } from "../lib/types";

interface ModelVersionRow {
  id: number;
  name: string;
  version: string;
  algorithm: string;
  trained_at: string;
  dataset_size: number;
  metrics: Record<string, any>;
  notes: string;
}

interface PerformancePayload {
  metadata: ModelMetadata;
  registry: Record<string, any>;
  versions: ModelVersionRow[];
  disclosure: string;
  disclaimer: string;
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
      <p className="label">{label}</p>
      <p className="mt-1 font-display text-xl font-semibold text-paper">{value}</p>
      {hint && <p className="text-[10px] text-mist">{hint}</p>}
    </div>
  );
}

export default function ModelsPage() {
  const { hasRole } = useAuth();
  const [data, setData] = useState<PerformancePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retraining, setRetraining] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await api<PerformancePayload>(ENDPOINTS.models);
      setData(response);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load model performance");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const retrain = async () => {
    setRetraining(true);
    try {
      await api("/api/models/train", { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retraining failed");
    } finally {
      setRetraining(false);
    }
  };

  if (loading) {
    return (
      <div className="glass flex h-64 items-center justify-center">
        <Spinner label="Loading held-out evaluation results" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-3">
        <ErrorNote message={error || "Model metadata is unavailable."} />
        <Button onClick={load} size="sm" variant="ghost">
          Retry
        </Button>
      </div>
    );
  }

  const meta = data.metadata;
  const xgb = meta.xgboost;
  const iforest = meta.isolation_forest;
  const importanceData = Object.entries(xgb.feature_importance ?? {})
    .map(([feature, value]) => ({ feature, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 10);
  const matrix = xgb.confusion_matrix;
  const totalPredictions = matrix.true_negative + matrix.false_positive + matrix.false_negative + matrix.true_positive;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">model lab</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">Detection model performance</h2>
          <p className="mt-1 max-w-2xl text-xs text-mist">
            Metrics are computed on a held-out, independently generated synthetic corpus. Scores are
            investigative signals — not production fraud probabilities.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="chip border-white/10 font-mono text-mist">{meta.model_version}</span>
          {hasRole("admin") && (
            <Button size="sm" variant="outline" onClick={retrain} disabled={retraining}>
              {retraining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Retrain
            </Button>
          )}
        </div>
      </div>

      {error && <ErrorNote message={error} />}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="precision" value={pct(xgb.precision)} hint="of flagged transactions were suspicious" />
        <Metric label="recall" value={pct(xgb.recall)} hint="of suspicious transactions were caught" />
        <Metric label="f1 score" value={xgb.f1.toFixed(3)} hint="harmonic mean" />
        <Metric
          label="false positive rate"
          value={pct(xgb.false_positive_rate, 2)}
          hint={`${matrix.false_positive} of ${matrix.false_positive + matrix.true_negative} normal`}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
        <Panel
          title="XGBoost classifier"
          subtitle={`${compactNumber(xgb.samples ?? meta.dataset.test_rows)} held-out transactions · ${xgb.positives ?? 0} suspicious`}
          action={<Cpu className="h-4 w-4 text-neon" />}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-white/[0.06] p-3">
              <p className="label">discrimination</p>
              <div className="mt-2 space-y-2">
                <ScoreMeter label="ROC AUC" value={(xgb.roc_auc ?? 0) * 100} color="#39FF88" helper={`${(xgb.roc_auc ?? 0).toFixed(4)}`} />
                <ScoreMeter label="PR AUC" value={(xgb.pr_auc ?? 0) * 100} color="#00C878" helper={`${(xgb.pr_auc ?? 0).toFixed(4)}`} />
                <div className="flex justify-between text-[11px]">
                  <span className="text-mist">decision threshold</span>
                  <span className="font-mono text-paper">{xgb.threshold ?? 0.5}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span className="text-mist">accuracy</span>
                  <span className="font-mono text-paper">{pct(xgb.accuracy ?? 0, 2)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] p-3">
              <p className="label">confusion matrix</p>
              <div className="mt-2 grid grid-cols-[auto_1fr_1fr] gap-1.5 text-center font-mono text-[10px]">
                <span />
                <span className="text-mist">pred normal</span>
                <span className="text-mist">pred risky</span>
                <span className="self-center text-left text-mist">actual normal</span>
                <span className="rounded bg-emerald/15 px-1 py-2 text-emerald-200">{matrix.true_negative}</span>
                <span className="rounded bg-amber/15 px-1 py-2 text-amber">{matrix.false_positive}</span>
                <span className="self-center text-left text-mist">actual risky</span>
                <span className="rounded bg-rose-500/15 px-1 py-2 text-rose-300">{matrix.false_negative}</span>
                <span className="rounded bg-neon/15 px-1 py-2 text-neon">{matrix.true_positive}</span>
              </div>
              <p className="mt-2 text-[10px] text-mist">
                {totalPredictions.toLocaleString()} scored · threshold {xgb.threshold ?? 0.5} · labels are
                synthetic scenario ground truth
              </p>
            </div>
          </div>

          <div className="mt-4">
            <p className="label mb-2">feature importance (gain)</p>
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={importanceData} layout="vertical" margin={{ left: 16, right: 10 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: "#81938A", fontSize: 9 }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="feature"
                    width={150}
                    tick={{ fill: "#81938A", fontSize: 9 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "#07140F",
                      border: "1px solid rgba(57,255,136,0.2)",
                      borderRadius: 8,
                      fontSize: 11,
                    }}
                    formatter={(value: any) => `${(Number(value) * 100).toFixed(1)}%`}
                  />
                  <Bar dataKey="value" radius={[0, 3, 3, 0]}>
                    {importanceData.map((entry, index) => (
                      <Cell key={entry.feature} fill={index < 3 ? "#39FF88" : "#164A36"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </Panel>

        <div className="space-y-4">
          <Panel title="Isolation Forest" subtitle="Unsupervised behavioural anomaly ranking" action={<Activity className="h-4 w-4 text-neon" />}>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {[
                ["ROC AUC (vs labels)", iforest.roc_auc !== null ? iforest.roc_auc.toFixed(4) : "—"],
                ["mean score · normal", (iforest.mean_score_normal ?? 0).toFixed(1)],
                ["mean score · suspicious", (iforest.mean_score_suspicious ?? 0).toFixed(1)],
                ["contamination", pct(iforest.contamination)],
                ["share flagged", pct(iforest.share_flagged)],
                ["features", "10"],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between rounded-md border border-white/[0.05] px-2 py-1.5">
                  <span className="text-mist">{label}</span>
                  <span className="font-mono text-paper">{value}</span>
                </div>
              ))}
            </div>
            <p className="mt-3 rounded-lg border border-white/[0.06] bg-black/25 p-2.5 text-[10px] leading-relaxed text-mist">
              {iforest.calibration}. A score of 95 means the transaction is more anomalous than 95% of
              the training corpus; it is not a fraud probability. Training fit on the synthetic corpus
              including scenario transactions, evaluation against scenario labels.
            </p>
          </Panel>

          <Panel title="Autoencoder (optional)" subtitle="Separate experiment — not part of the primary score" action={<FlaskConical className="h-4 w-4 text-neon" />}>
            {meta.autoencoder.status === "enabled" ? (
              <div className="space-y-2 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-mist">runtime</span>
                  <span className="font-mono text-paper">{String(meta.autoencoder.runtime ?? "—")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-mist">precision / recall</span>
                  <span className="font-mono text-paper">
                    {pct(Number(meta.autoencoder.precision ?? 0), 2)} / {pct(Number(meta.autoencoder.recall ?? 0), 2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-mist">ROC AUC</span>
                  <span className="font-mono text-paper">
                    {meta.autoencoder.roc_auc !== null && meta.autoencoder.roc_auc !== undefined
                      ? Number(meta.autoencoder.roc_auc).toFixed(4)
                      : "—"}
                  </span>
                </div>
                <p className="text-[10px] leading-relaxed text-mist">
                  Reconstruction error over the same behavioural features, calibrated as a percentile of
                  training reconstruction error.
                </p>
              </div>
            ) : (
              <div className="space-y-2 text-[11px] text-mist">
                <p>Experiment is disabled in this environment.</p>
                <p className="rounded-lg border border-white/[0.06] bg-black/25 p-2.5 text-[10px] leading-relaxed">
                  Set <span className="font-mono text-neon">AUTOENCODER_ENABLED=true</span> and restart the API to
                  train the autoencoder. PyTorch is {meta.autoencoder.torch_installed ? "installed" : "not installed"};
                  a scikit-learn MLP autoencoder is used as a functional fallback.
                </p>
              </div>
            )}
          </Panel>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Training corpus" subtitle="Held-out evaluation, no account overlap" action={<Database className="h-4 w-4 text-neon" />}>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            {[
              ["training rows", meta.dataset.train_rows.toLocaleString()],
              ["validation rows", meta.dataset.validation_rows.toLocaleString()],
              ["test rows", meta.dataset.test_rows.toLocaleString()],
              ["features", String(meta.dataset.features)],
              ["suspicious share", pct(meta.dataset.suspicious_share)],
              ["split strategy", meta.dataset.split_strategy],
            ].map(([label, value]) => (
              <div key={label} className="rounded-md border border-white/[0.05] px-2 py-1.5">
                <p className="label">{label}</p>
                <p className="mt-0.5 text-paper">{value}</p>
              </div>
            ))}
          </div>
          <div className="mt-3">
            <p className="label mb-1.5">scenario mix in test corpus</p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(meta.dataset.scenario_mix).map(([code, count]) => (
                <span key={code} className="chip border-white/10 text-mist">
                  {code}: {count}
                </span>
              ))}
            </div>
          </div>
        </Panel>

        <Panel title="Weight calibration" subtitle="Derived from validation-set component AUCs" action={<Sparkles className="h-4 w-4 text-neon" />}>
          <div className="space-y-2">
            {Object.entries(meta.weight_calibration.weights).map(([component, weight]) => (
              <div key={component}>
                <div className="flex justify-between text-[11px]">
                  <span className="capitalize text-mist">{component}</span>
                  <span className="font-mono text-paper">
                    {weight.toFixed(3)} · AUC {(meta.weight_calibration.univariate_auc[component] ?? 0).toFixed(3)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full bg-neon/70" style={{ width: `${weight * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[10px] leading-relaxed text-mist">
            Suggested weights are normalised univariate discriminative strength on the validation split.
            Operators may override them in Settings; changes are audited and do not retrain the models.
          </p>
        </Panel>
      </div>

      <Panel title="Model registry" subtitle="Artifacts and persisted metrics" dense>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left">
            <thead>
              <tr className="border-b border-white/[0.06]">
                <th className="table-head px-4 py-2">model</th>
                <th className="table-head px-3 py-2">algorithm</th>
                <th className="table-head px-3 py-2">trained</th>
                <th className="table-head px-3 py-2 text-right">dataset</th>
                <th className="table-head px-4 py-2">notes</th>
              </tr>
            </thead>
            <tbody>
              {data.versions.map((version) => (
                <tr key={version.id} className="border-b border-white/[0.03]">
                  <td className="px-4 py-2 font-mono text-[11px] text-paper">
                    {version.name} <span className="text-mist">v{version.version}</span>
                  </td>
                  <td className="px-3 py-2 text-[11px] text-mist">{version.algorithm}</td>
                  <td className="px-3 py-2 font-mono text-[10px] text-mist">
                    {new Date(version.trained_at).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[11px] text-paper">
                    {version.dataset_size.toLocaleString()}
                  </td>
                  <td className="max-w-[360px] px-4 py-2 text-[10px] leading-snug text-mist">
                    {version.notes}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className={clsx("rounded-xl border border-amber/20 bg-amber/[0.05] px-4 py-3 text-[10px] leading-relaxed text-amber/90")}>
        <p className="font-mono uppercase tracking-wider">limitations</p>
        <p className="mt-1">{data.disclosure || meta.disclosure}</p>
        <p className="mt-1">{data.disclaimer}</p>
      </div>
    </div>
  );
}
