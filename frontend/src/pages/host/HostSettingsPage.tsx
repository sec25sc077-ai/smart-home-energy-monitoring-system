import { Inbox, Mail, RefreshCw, RotateCcw, Save, Server, Settings2, ShieldCheck, Wifi } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Field, Input, PageHeader, SectionCard, Spinner, Toggle } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, titleCase } from "../../lib/format";

interface SystemSettingsValues {
  default_tariff_rate: number;
  default_monthly_budget: number;
  default_wastage_power_threshold_w: number;
  default_wastage_duration_seconds: number;
  auto_start_simulation: boolean;
  sim_tick_seconds: number;
  login_max_attempts: number;
  login_lock_minutes: number;
}

interface HostSettingsResponse {
  settings: SystemSettingsValues;
  env_defaults: SystemSettingsValues;
  public_config: Record<string, unknown>;
  mqtt: Record<string, unknown>;
  iot_ingest: { api_key_configured: boolean; endpoints: string[] };
  security: Record<string, string | number | boolean | null>;
}

interface ContactMessage {
  id: number; name: string; email: string; subject: string; message: string; is_read: boolean; created_at: string;
}

interface SettingsForm {
  default_tariff_rate: string;
  default_monthly_budget: string;
  default_wastage_power_threshold_w: string;
  default_wastage_duration_seconds: string;
  sim_tick_seconds: string;
  login_max_attempts: string;
  login_lock_minutes: string;
  auto_start_simulation: boolean;
}

function toForm(v: SystemSettingsValues): SettingsForm {
  return {
    default_tariff_rate: String(v.default_tariff_rate),
    default_monthly_budget: String(v.default_monthly_budget),
    default_wastage_power_threshold_w: String(v.default_wastage_power_threshold_w),
    default_wastage_duration_seconds: String(v.default_wastage_duration_seconds),
    sim_tick_seconds: String(v.sim_tick_seconds),
    login_max_attempts: String(v.login_max_attempts),
    login_lock_minutes: String(v.login_lock_minutes),
    auto_start_simulation: Boolean(v.auto_start_simulation),
  };
}

export default function HostSettingsPage() {
  const { data, loading, error, reload } = useFetch<HostSettingsResponse>("/host/settings");
  const messages = useFetch<{ count: number; messages: ContactMessage[] }>("/host/contact-messages");
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [inboxFeedback, setInboxFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (data) setForm(toForm(data.settings));
  }, [data]);

  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => setForm((prev) => (prev ? { ...prev, [key]: value } : prev));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setSaveError(null); setFeedback(null); setFormError(null);
    const numeric: Record<string, [number, number, string]> = {
      default_tariff_rate: [0, 1000, "Default tariff rate"],
      default_monthly_budget: [0, 100000000, "Default monthly budget"],
      default_wastage_power_threshold_w: [5, 20000, "Default wastage threshold"],
      default_wastage_duration_seconds: [5, 3600, "Default wastage duration"],
      sim_tick_seconds: [1, 120, "Simulation tick seconds"],
      login_max_attempts: [3, 10, "Login max attempts"],
      login_lock_minutes: [1, 120, "Login lock minutes"],
    };
    for (const [key, [min, max, label]] of Object.entries(numeric)) {
      const value = Number(form[key as keyof SettingsForm]);
      if (Number.isNaN(value) || value < min || value > max) {
        setFormError(`${label} must be between ${min} and ${max}.`);
        return;
      }
    }
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/host/settings", {
        method: "PATCH",
        body: {
          default_tariff_rate: Number(form.default_tariff_rate),
          default_monthly_budget: Number(form.default_monthly_budget),
          default_wastage_power_threshold_w: Number(form.default_wastage_power_threshold_w),
          default_wastage_duration_seconds: Number(form.default_wastage_duration_seconds),
          sim_tick_seconds: Number(form.sim_tick_seconds),
          login_max_attempts: Number(form.login_max_attempts),
          login_lock_minutes: Number(form.login_lock_minutes),
          auto_start_simulation: form.auto_start_simulation,
        },
      });
      setFeedback(res.message || "System settings saved and applied.");
      await reload(true);
    } catch (err) {
      setSaveError((err as ApiError).detail || "Could not save system settings.");
    } finally {
      setBusy(false);
    }
  };

  const markMessageRead = async (id: number) => {
    setInboxFeedback(null);
    try {
      await api(`/host/contact-messages/${id}/read`, { method: "PATCH" });
      setInboxFeedback("Message marked as read.");
      await messages.reload(true);
    } catch (err) {
      setInboxFeedback((err as ApiError).detail || "Could not update the message.");
    }
  };

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl font-semibold text-paper">System Settings</h1>
        <Alert tone="crit" title="Could not load settings">{error.detail}</Alert>
        <Button variant="secondary" onClick={() => void reload()}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="System Settings"
        subtitle="Owner-controlled platform defaults. Saved values are stored in the database and applied at runtime. Secrets (SMTP keys, API keys, database URLs) are configured only through environment variables and are never displayed here."
        actions={loading && data ? <Spinner /> : undefined}
      />

      {feedback && <Alert tone="ok" title="Saved">{feedback}</Alert>}

      {!data || !form ? (
        <div className="space-y-4">{[...Array(3)].map((_, i) => <div key={i} className="skeleton h-44 w-full" />)}</div>
      ) : (
        <>
          <form onSubmit={save} noValidate className="grid gap-5 xl:grid-cols-2">
            <SectionCard
              title={<span className="inline-flex items-center gap-2"><Settings2 size={16} className="text-cyan" /> Defaults for new households</span>}
              subtitle="Applied when a household registers or is created by the host. Existing households keep their own values."
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Default tariff rate (INR/kWh)" htmlFor="hs-tariff"><Input id="hs-tariff" type="number" step="0.01" min="0" max="1000" value={form.default_tariff_rate} onChange={(e) => set("default_tariff_rate", e.target.value)} /></Field>
                <Field label="Default monthly budget (INR)" htmlFor="hs-budget"><Input id="hs-budget" type="number" step="10" min="0" value={form.default_monthly_budget} onChange={(e) => set("default_monthly_budget", e.target.value)} /></Field>
                <Field label="Default wastage power threshold (W)" htmlFor="hs-wthr" hint="Room-type allowances are added on top (e.g. kitchen fridge)."><Input id="hs-wthr" type="number" step="1" min="5" max="20000" value={form.default_wastage_power_threshold_w} onChange={(e) => set("default_wastage_power_threshold_w", e.target.value)} /></Field>
                <Field label="Default wastage duration (s)" htmlFor="hs-wdur"><Input id="hs-wdur" type="number" step="1" min="5" max="3600" value={form.default_wastage_duration_seconds} onChange={(e) => set("default_wastage_duration_seconds", e.target.value)} /></Field>
              </div>
            </SectionCard>

            <SectionCard
              title={<span className="inline-flex items-center gap-2"><RefreshCw size={16} className="text-cyan" /> Simulation & security policy</span>}
              subtitle="Runtime defaults for the simulator and login protection. A tick interval change takes effect on the next simulation tick."
            >
              <div className="space-y-3">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Simulation tick (s)" htmlFor="hs-tick"><Input id="hs-tick" type="number" step="0.5" min="1" max="120" value={form.sim_tick_seconds} onChange={(e) => set("sim_tick_seconds", e.target.value)} /></Field>
                  <Field label="Login max attempts" htmlFor="hs-att"><Input id="hs-att" type="number" min="3" max="10" value={form.login_max_attempts} onChange={(e) => set("login_max_attempts", e.target.value)} /></Field>
                  <Field label="Lockout minutes" htmlFor="hs-lock"><Input id="hs-lock" type="number" min="1" max="120" value={form.login_lock_minutes} onChange={(e) => set("login_lock_minutes", e.target.value)} /></Field>
                </div>
                <Toggle checked={form.auto_start_simulation} onChange={(v) => set("auto_start_simulation", v)} label="Auto-start simulation for newly created households" description="Applies only to households created after saving. Existing simulations keep their current state." />
              </div>

              {formError && <Alert tone="crit" title="Check the values" className="mt-4">{formError}</Alert>}
              {saveError && <Alert tone="crit" title="Settings not saved" className="mt-4">{saveError}</Alert>}

              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="submit" icon={Save} loading={busy}>{busy ? "Saving…" : "Save system settings"}</Button>
                <Button type="button" variant="ghost" icon={RotateCcw} onClick={() => { setForm(toForm(data.env_defaults)); setFormError(null); setSaveError(null); setFeedback("Form reset to the server environment defaults. Click Save to apply them."); }}>Reset form to env defaults</Button>
              </div>
              <p className="mt-2 text-[11px] text-muted">Environment defaults come from server configuration; database overrides take precedence once saved.</p>
            </SectionCard>
          </form>

          <div className="grid gap-4 xl:grid-cols-3">
            <SectionCard title={<span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-cyan" /> Security configuration</span>} subtitle="Read-only. Authentication parameters come from server environment variables.">
              <div className="space-y-1.5 text-xs">
                {Object.entries(data.security).map(([key, value]) => (
                  <div key={key} className="flex items-start justify-between gap-3 border-b border-ice/[0.06] py-1.5 last:border-0">
                    <span className="text-muted">{titleCase(key)}</span>
                    <span className="max-w-[58%] break-words text-right font-medium text-paper">{typeof value === "boolean" ? (value ? "Yes" : "No") : String(value ?? "—")}</span>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title={<span className="inline-flex items-center gap-2"><Wifi size={16} className="text-cyan" /> MQTT & IoT ingestion</span>} subtitle="MQTT bridge state and authenticated REST ingestion endpoints.">
              <p className="mb-2 text-xs text-muted">IoT API key: {data.iot_ingest.api_key_configured ? <Badge tone="ok">Configured (X-IoT-Key)</Badge> : <Badge tone="warn">Not set — open ingest for prototype</Badge>}</p>
              <div className="space-y-1.5">
                {data.iot_ingest.endpoints.map((ep) => (
                  <p key={ep} className="rounded-lg border border-ice/10 bg-void/40 px-3 py-2 font-mono text-[11px] text-ice">POST {ep}</p>
                ))}
              </div>
              <div className="mt-3 space-y-1.5 text-xs">
                {Object.entries(data.mqtt).map(([key, value]) => (
                  <div key={key} className="flex items-start justify-between gap-3 border-b border-ice/[0.06] py-1.5 last:border-0">
                    <span className="text-muted">MQTT {key.replace(/_/g, " ")}</span>
                    <span className="max-w-[58%] break-words text-right font-medium text-paper">{typeof value === "boolean" ? (value ? "Yes" : "No") : String(value ?? "—")}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">MQTT connection settings (broker URL, username, password, topic prefix) are environment variables: <span className="font-mono text-ice">MQTT_ENABLED</span>, <span className="font-mono text-ice">MQTT_BROKER_URL</span>, <span className="font-mono text-ice">MQTT_USERNAME</span>, <span className="font-mono text-ice">MQTT_PASSWORD</span>.</p>
            </SectionCard>

            <SectionCard title={<span className="inline-flex items-center gap-2"><Server size={16} className="text-cyan" /> Public configuration</span>} subtitle="Non-secret values the backend exposes to the frontend.">
              <div className="space-y-1.5 text-xs">
                {Object.entries(data.public_config).map(([key, value]) => (
                  <div key={key} className="flex items-start justify-between gap-3 border-b border-ice/[0.06] py-1.5 last:border-0">
                    <span className="text-muted">{titleCase(key)}</span>
                    <span className="max-w-[58%] break-words text-right font-medium text-paper">{typeof value === "boolean" ? (value ? "Yes" : "No") : typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "—")}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted"><Mail size={13} className="mt-0.5 shrink-0 text-ice" /> To enable real email OTP delivery, set <span className="font-mono text-ice">EMAIL_PROVIDER</span> and the provider API key (e.g. <span className="font-mono text-ice">RESEND_API_KEY</span>, <span className="font-mono text-ice">EMAIL_FROM</span>) on the backend host, then restart the service.</p>
            </SectionCard>
          </div>

          <SectionCard
            title={<span className="inline-flex items-center gap-2"><Inbox size={16} className="text-cyan" /> Contact messages ({messages.data?.count ?? 0})</span>}
            subtitle="Enquiries submitted from the landing page contact form."
            actions={<Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => void messages.reload(true)}>Refresh</Button>}
          >
            {inboxFeedback && <Alert tone="info" className="mb-3">{inboxFeedback}</Alert>}
            {messages.error && !messages.data ? (
              <Alert tone="crit" title="Could not load messages">{messages.error.detail}</Alert>
            ) : !messages.data ? (
              <div className="skeleton h-24 w-full" />
            ) : messages.data.messages.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">No contact messages yet.</p>
            ) : (
              <div className="space-y-2.5">
                {messages.data.messages.map((m) => (
                  <div key={m.id} className={`rounded-xl border p-4 ${m.is_read ? "border-ice/10 bg-void/30" : "border-electric/25 bg-void/50"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {!m.is_read && <span className="h-2 w-2 rounded-full bg-cyan" />}
                        <p className="text-sm font-semibold text-paper">{m.subject || "No subject"}</p>
                        <Badge tone={m.is_read ? "muted" : "info"}>{m.is_read ? "Read" : "Unread"}</Badge>
                      </div>
                      <span className="text-[11px] text-muted">{fmtDateTime(m.created_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted">{m.name} · {m.email}</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-paper/90">{m.message}</p>
                    {!m.is_read && <div className="mt-3"><Button variant="secondary" size="sm" onClick={() => void markMessageRead(m.id)}>Mark as read</Button></div>}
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
