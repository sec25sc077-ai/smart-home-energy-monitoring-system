import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  CheckCircle2,
  Database,
  KeyRound,
  Loader2,
  Lock,
  Save,
  ServerCog,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Button, ErrorNote, Panel, ScoreMeter, Spinner } from "../components/ui";
import { api, ENDPOINTS } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { SettingsPayload } from "../lib/types";

interface SystemPayload {
  environment: string;
  database: { engine: string; status: string; url_scheme: string };
  ai: { configured: boolean; model: string | null; fallback: string };
  security: Record<string, string | string[]>;
  models: Record<string, any>;
  dataset: Record<string, any>;
  last_transaction_at: string | null;
  frontend_origin: string;
}

interface AuditEntry {
  id: number;
  actor: string;
  action: string;
  entity: string;
  entity_id: string;
  detail: string;
  created_at: string;
}

const WEIGHT_KEYS = [
  { key: "behaviour", label: "Behavioural anomaly (B)" },
  { key: "graph", label: "Graph / network (G)" },
  { key: "temporal", label: "Temporal transaction (T)" },
  { key: "identity", label: "Identity / verification (I)" },
];

const THRESHOLD_KEYS = [
  { key: "moderate", label: "Moderate at" },
  { key: "high", label: "High at" },
  { key: "critical", label: "Critical at" },
  { key: "alert_threshold", label: "Create alert at" },
];

export default function SettingsPage() {
  const { hasRole, user } = useAuth();
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [system, setSystem] = useState<SystemPayload | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [thresholds, setThresholds] = useState<Record<string, number>>({});
  const [interval, setInterval] = useState(2.5);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [demo, setDemo] = useState<any>(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [mfaEnabled, setMfaEnabled] = useState(Boolean(user?.mfa_enabled));
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaUri, setMfaUri] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaPassword, setMfaPassword] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaMessage, setMfaMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const settingsResponse = await api<SettingsPayload>(ENDPOINTS.settings);
      setSettings(settingsResponse);
      setWeights(settingsResponse.weights);
      setThresholds(settingsResponse.thresholds);
      setInterval(settingsResponse.simulation_interval_seconds);
      const systemResponse = await api<SystemPayload>(ENDPOINTS.system).catch(() => null);
      setSystem(systemResponse);
      if (user && ["senior_analyst", "admin"].includes(user.role)) {
        const auditResponse = await api<{ items: AuditEntry[] }>(ENDPOINTS.audit, { params: { limit: 40 } }).catch(
          () => ({ items: [] })
        );
        setAudit(auditResponse.items);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load settings");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    try {
      const response = await api<SettingsPayload>(ENDPOINTS.settings, {
        method: "PUT",
        body: {
          weights,
          thresholds,
          simulation_interval_seconds: interval,
        },
      });
      setSettings(response);
      setSaved(true);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings");
    } finally {
      setSaving(false);
    }
  };

  const startMfa = async () => {
    setMfaBusy(true);
    setMfaMessage(null);
    try {
      const response = await api<{ secret: string; otpauth_uri: string }>(ENDPOINTS.mfaSetup, {
        method: "POST",
        body: { password: mfaPassword },
      });
      setMfaSecret(response.secret);
      setMfaUri(response.otpauth_uri);
      setMfaMessage("Add the key to your authenticator app, then confirm a generated code.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start MFA setup");
    } finally {
      setMfaBusy(false);
    }
  };

  const enableMfa = async () => {
    setMfaBusy(true);
    try {
      await api(ENDPOINTS.mfaEnable, { method: "POST", body: { code: mfaCode.trim() } });
      setMfaEnabled(true);
      setMfaSecret(null);
      setMfaUri(null);
      setMfaCode("");
      setMfaPassword("");
      setMfaMessage("Two-factor authentication is now required at sign-in.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not enable MFA");
    } finally {
      setMfaBusy(false);
    }
  };

  const disableMfa = async () => {
    setMfaBusy(true);
    try {
      await api(ENDPOINTS.mfaDisable, {
        method: "POST",
        body: { password: mfaPassword, code: mfaCode.trim() },
      });
      setMfaEnabled(false);
      setMfaCode("");
      setMfaPassword("");
      setMfaMessage("Two-factor authentication disabled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disable MFA");
    } finally {
      setMfaBusy(false);
    }
  };

  const runDemo = async () => {
    setDemoLoading(true);
    try {
      const response = await api(ENDPOINTS.securityDemo, { method: "POST" });
      setDemo(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Security self-check failed");
    } finally {
      setDemoLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="glass flex h-64 items-center justify-center">
        <Spinner label="Loading platform configuration" />
      </div>
    );
  }

  const weightTotal = Object.values(weights).reduce((sum, value) => sum + value, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-neon/80">configuration</p>
          <h2 className="mt-1 font-display text-xl font-medium text-paper">Platform settings</h2>
          <p className="mt-1 text-xs text-mist">
            Risk weights, thresholds, integration status and audit trail. Secrets stay server-side.
          </p>
        </div>
        <span className="chip border-white/10 text-mist">
          <Lock className="h-3 w-3" /> {user?.role?.replace("_", " ")}
        </span>
      </div>

      {error && <ErrorNote message={error} />}

      <div className="grid gap-4 xl:grid-cols-[1.1fr_1fr]">
        <Panel
          title="Unified risk engine"
          subtitle="R = w₁·B + w₂·G + w₃·T + w₄·I"
          action={
            <Button size="sm" variant="outline" onClick={save} disabled={!hasRole("admin") || saving}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save
            </Button>
          }
        >
          <div className="space-y-3">
            {WEIGHT_KEYS.map((item) => (
              <div key={item.key}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-mist">{item.label}</span>
                  <span className="font-mono text-paper">{(weights[item.key] ?? 0).toFixed(3)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={weights[item.key] ?? 0}
                  disabled={!hasRole("admin")}
                  onChange={(event) =>
                    setWeights((previous) => ({ ...previous, [item.key]: Number(event.target.value) }))
                  }
                  className="mt-1 w-full"
                />
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-mist">sum before normalisation</span>
              <span className={`font-mono ${Math.abs(weightTotal - 1) > 0.001 ? "text-amber" : "text-neon"}`}>
                {weightTotal.toFixed(3)}
              </span>
            </div>
            <p className="mt-1 text-[9px] leading-relaxed text-mist/70">
              Weights are normalised to sum to 1 at inference time. Suggested values from validation
              calibration are on the Model Lab page.
            </p>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {THRESHOLD_KEYS.map((item) => (
              <div key={item.key}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-mist">{item.label}</span>
                  <span className="font-mono text-paper">{(thresholds[item.key] ?? 0).toFixed(0)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={thresholds[item.key] ?? 0}
                  disabled={!hasRole("admin")}
                  onChange={(event) =>
                    setThresholds((previous) => ({ ...previous, [item.key]: Number(event.target.value) }))
                  }
                  className="mt-1 w-full"
                />
              </div>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] px-3 py-2">
            <div>
              <p className="text-[11px] text-paper">Simulation interval</p>
              <p className="text-[10px] text-mist">Seconds between generated scenario bursts</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0.5}
                max={60}
                step={0.5}
                value={interval}
                disabled={!hasRole("admin")}
                onChange={(event) => setInterval(Number(event.target.value))}
                className="field w-20 py-1 text-center font-mono text-xs"
              />
              <span className="font-mono text-[10px] text-mist">sec</span>
            </div>
          </div>

          {!hasRole("admin") && (
            <p className="mt-3 text-[10px] text-amber/80">
              Read-only: changing weights and thresholds requires the administrator role.
            </p>
          )}
          {saved && (
            <p className="mt-2 flex items-center gap-1 text-[10px] text-neon">
              <CheckCircle2 className="h-3 w-3" /> settings saved and audited
            </p>
          )}
        </Panel>

        <div className="space-y-4">
          <Panel title="Integration status" subtitle="No secrets are exposed to the browser">
            <div className="space-y-2 text-[11px]">
              <div className="flex items-center gap-2">
                {settings?.ai_configured ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-neon" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-amber" />
                )}
                <span className="text-paper">Gemini explanation assistant</span>
                <span className="ml-auto font-mono text-[10px] text-mist">
                  {settings?.ai_configured ? settings.ai_model : "not configured"}
                </span>
              </div>
              {!settings?.ai_configured && (
                <p className="rounded-md border border-amber/15 bg-amber/[0.04] px-2 py-1.5 text-[9px] leading-relaxed text-amber/80">
                  Set GEMINI_API_KEY in backend/.env to enable Gemini. The platform currently uses the
                  deterministic local explainer.
                </p>
              )}
              <div className="flex items-center gap-2">
                <Database className="h-3.5 w-3.5 text-neon" />
                <span className="text-paper">Database</span>
                <span className="ml-auto font-mono text-[10px] text-mist">
                  {system?.database.engine ?? settings?.database} · {system?.database.status ?? "connected"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <ServerCog className="h-3.5 w-3.5 text-neon" />
                <span className="text-paper">Model registry</span>
                <span className="ml-auto font-mono text-[10px] text-mist">
                  {system?.models?.isolation_forest && system?.models?.xgboost ? "loaded" : "training"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 text-neon" />
                <span className="text-paper">Session tokens</span>
                <span className="ml-auto font-mono text-[10px] text-mist">HMAC-SHA256 · 12h</span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-neon" />
                <span className="text-paper">Dataset</span>
                <span className="ml-auto font-mono text-[10px] text-mist">
                  {system?.dataset?.train_rows ?? "—"} train rows
                </span>
              </div>
            </div>
          </Panel>

          <Panel
            title="Multi-factor authentication"
            subtitle={mfaEnabled ? "Authenticator app active" : "Optional authenticator-app second factor"}
          >
            <div className="space-y-2.5 text-[11px]">
              <div className="flex items-center gap-2">
                {mfaEnabled ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-neon" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-amber" />
                )}
                <span className="text-paper">TOTP · RFC 6238</span>
                <span className="ml-auto font-mono text-[10px] text-mist">
                  {mfaEnabled ? "enabled" : "disabled"}
                </span>
              </div>

              {mfaEnabled ? (
                <div className="space-y-2">
                  <input
                    type="password"
                    className="field py-1 text-xs"
                    placeholder="current password"
                    autoComplete="current-password"
                    value={mfaPassword}
                    onChange={(event) => setMfaPassword(event.target.value)}
                  />
                  <input
                    className="field py-1 text-center font-mono text-xs tracking-[0.3em]"
                    placeholder="6-digit code"
                    inputMode="numeric"
                    maxLength={6}
                    value={mfaCode}
                    onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
                  />
                  <Button size="sm" variant="ghost" onClick={disableMfa} disabled={mfaBusy || !mfaPassword || mfaCode.length !== 6}>
                    Disable MFA
                  </Button>
                </div>
              ) : mfaSecret ? (
                <div className="space-y-2">
                  <p className="text-[10px] leading-relaxed text-mist">
                    Add this key to your authenticator app, then enter the generated code.
                  </p>
                  <code className="block break-all rounded-md border border-white/[0.06] bg-black/40 p-2 font-mono text-[10px] text-neon/80">
                    {mfaSecret}
                  </code>
                  <p className="break-all font-mono text-[9px] text-mist/70">{mfaUri}</p>
                  <input
                    className="field py-1 text-center font-mono text-xs tracking-[0.3em]"
                    placeholder="6-digit code"
                    inputMode="numeric"
                    maxLength={6}
                    value={mfaCode}
                    onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
                  />
                  <Button size="sm" variant="ghost" onClick={enableMfa} disabled={mfaBusy || mfaCode.length !== 6}>
                    Verify and enable
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-[10px] leading-relaxed text-mist">
                    Requires your current password. Sign-in will then also ask for a 6-digit code.
                  </p>
                  <input
                    type="password"
                    className="field py-1 text-xs"
                    placeholder="current password"
                    autoComplete="current-password"
                    value={mfaPassword}
                    onChange={(event) => setMfaPassword(event.target.value)}
                  />
                  <Button size="sm" variant="ghost" onClick={startMfa} disabled={mfaBusy || !mfaPassword}>
                    Set up MFA
                  </Button>
                </div>
              )}
              {mfaMessage && <p className="text-[10px] text-neon">{mfaMessage}</p>}
            </div>
          </Panel>

          <Panel
            title="Security primitives"
            subtitle="Live self-check on the synthetic corpus"
            action={
              <Button size="sm" variant="ghost" onClick={runDemo} disabled={demoLoading}>
                {demoLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                Run self-check
              </Button>
            }
          >
            <ul className="space-y-1.5 text-[10px] text-mist">
              <li>• Passwords: PBKDF2-HMAC-SHA256, 210k iterations, per-user salt</li>
              <li>• Transactions: SHA-256 canonical payload integrity hash</li>
              <li>• Signing: ECDSA P-256 / SHA-256</li>
              <li>• Sensitive data at rest: AES-256-GCM</li>
              <li>• RBAC: analyst → senior analyst → administrator</li>
            </ul>
            {demo && (
              <div className="mt-3 space-y-2 font-mono text-[9px]">
                <div className="rounded-md border border-white/[0.06] bg-black/40 p-2">
                  <p className="text-mist">SHA-256</p>
                  <p className="break-all text-neon/80">{demo.integrity?.sha256}</p>
                </div>
                <div className="rounded-md border border-white/[0.06] bg-black/40 p-2">
                  <p className="text-mist">signature ({demo.signature?.algorithm})</p>
                  <p className="break-all text-paper/80">{demo.signature?.signature?.slice(0, 96)}…</p>
                </div>
                <div className="rounded-md border border-white/[0.06] bg-black/40 p-2">
                  <p className="text-mist">AES-256-GCM ciphertext</p>
                  <p className="break-all text-paper/80">{demo.encryption?.ciphertext?.slice(0, 64)}…</p>
                </div>
                <p className="text-mist/70">{demo.note}</p>
              </div>
            )}
          </Panel>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Panel title="Detection thresholds" subtitle="Current posture">
          <div className="space-y-2.5">
            <ScoreMeter label="alert generation" value={thresholds.alert_threshold ?? 0} color="#FFB020" helper="new alerts above this score" />
            <ScoreMeter label="high band" value={thresholds.high ?? 0} color="#FF8A3D" />
            <ScoreMeter label="critical band" value={thresholds.critical ?? 0} color="#FF4D5A" />
          </div>
          <p className="mt-3 text-[10px] leading-relaxed text-mist">
            These bands prioritise investigator attention. They are not legal determinations and do not
            trigger automated action.
          </p>
          <Link to="/models" className="mt-3 inline-block text-[11px] text-neon hover:underline">
            view calibration & model metrics →
          </Link>
        </Panel>

        <Panel title="Audit log" subtitle="Most recent 40 platform events" dense>
          <div className="max-h-[320px] overflow-y-auto">
            <table className="w-full text-left">
              <thead className="sticky top-0 bg-ink/95">
                <tr className="border-b border-white/[0.06]">
                  <th className="table-head px-4 py-2">time</th>
                  <th className="table-head px-3 py-2">actor</th>
                  <th className="table-head px-3 py-2">action</th>
                  <th className="table-head px-4 py-2">entity</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((entry) => (
                  <tr key={entry.id} className="border-b border-white/[0.03]">
                    <td className="px-4 py-1.5 font-mono text-[9px] text-mist">
                      {new Date(entry.created_at).toLocaleTimeString()}
                    </td>
                    <td className="px-3 py-1.5 text-[10px] text-paper">{entry.actor}</td>
                    <td className="px-3 py-1.5 font-mono text-[10px] text-mist">{entry.action}</td>
                    <td className="px-4 py-1.5 font-mono text-[9px] text-mist">
                      {entry.entity}
                      {entry.entity_id ? `:${entry.entity_id}` : ""}
                    </td>
                  </tr>
                ))}
                {audit.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-xs text-mist">
                      Audit entries require senior analyst or admin access.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-[10px] leading-relaxed text-mist">
        API keys are read only by the FastAPI backend from environment variables. This interface never
        receives, stores or displays secret values. For production, terminate TLS at the edge, rotate
        SECRET_KEY, set a strong BOOTSTRAP_PASSWORD and connect a managed PostgreSQL instance.
      </div>
    </div>
  );
}
