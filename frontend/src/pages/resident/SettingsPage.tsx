import { Bell, Building2, KeyRound, Lock, LogOut, Save, ShieldCheck, SlidersHorizontal, UserRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Button, Field, Input, PasswordInput, SectionCard, Toggle } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { api, ApiError, useFetch } from "../../hooks/useApi";

interface ResidentSettings {
  profile: { full_name: string; email: string; mobile: string; notify_email: boolean; notify_in_app: boolean };
  household: { id: number; name: string; address: string; is_demo: boolean };
  energy: {
    currency: string;
    tariff_rate: number;
    monthly_budget: number;
    wastage_power_threshold_w: number;
    wastage_duration_seconds: number;
    occupancy_timeout_seconds: number;
    high_power_threshold_w: number;
    night_start_hour: number;
    night_end_hour: number;
    baseline_exempt_w: number;
  };
  notifications: { household_in_app: boolean; household_email: boolean; personal_in_app: boolean; personal_email: boolean };
  privacy: { share_analytics: boolean };
  email_delivery_configured: boolean;
}

interface SettingsForm {
  full_name: string;
  mobile: string;
  household_name: string;
  address: string;
  tariff_rate: string;
  monthly_budget: string;
  wastage_power_threshold_w: string;
  wastage_duration_seconds: string;
  occupancy_timeout_seconds: string;
  high_power_threshold_w: string;
  baseline_exempt_w: string;
  night_start_hour: string;
  night_end_hour: string;
  notify_in_app: boolean;
  notify_email: boolean;
  privacy_share_analytics: boolean;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);

function toForm(data: ResidentSettings): SettingsForm {
  return {
    full_name: data.profile.full_name,
    mobile: data.profile.mobile || "",
    household_name: data.household.name,
    address: data.household.address,
    tariff_rate: String(data.energy.tariff_rate),
    monthly_budget: String(data.energy.monthly_budget),
    wastage_power_threshold_w: String(data.energy.wastage_power_threshold_w),
    wastage_duration_seconds: String(data.energy.wastage_duration_seconds),
    occupancy_timeout_seconds: String(data.energy.occupancy_timeout_seconds),
    high_power_threshold_w: String(data.energy.high_power_threshold_w),
    baseline_exempt_w: String(data.energy.baseline_exempt_w),
    night_start_hour: String(data.energy.night_start_hour),
    night_end_hour: String(data.energy.night_end_hour),
    notify_in_app: data.profile.notify_in_app,
    notify_email: data.profile.notify_email,
    privacy_share_analytics: data.privacy.share_analytics,
  };
}

export default function SettingsPage() {
  const { logout, refreshUser, user } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useFetch<ResidentSettings>("/resident/settings");
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (data) setForm(toForm(data));
  }, [data]);

  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => setForm((prev) => (prev ? { ...prev, [key]: value } : prev));

  const validate = (f: SettingsForm): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (f.full_name.trim().length < 2) errors.full_name = "Enter your full name.";
    if (f.household_name.trim().length < 2) errors.household_name = "Enter a household name.";
    if (f.address.trim().length < 5) errors.address = "Enter your address or location.";
    const numeric: [keyof SettingsForm, string, number, number][] = [
      ["tariff_rate", "Tariff rate", 0, 100],
      ["monthly_budget", "Monthly budget", 0, 10000000],
      ["wastage_power_threshold_w", "Wastage power threshold", 5, 20000],
      ["wastage_duration_seconds", "Wastage duration", 5, 3600],
      ["occupancy_timeout_seconds", "Occupancy timeout", 10, 3600],
      ["high_power_threshold_w", "High power threshold", 100, 20000],
      ["baseline_exempt_w", "Baseline exemption", 0, 5000],
    ];
    numeric.forEach(([key, label, min, max]) => {
      const value = Number(f[key]);
      if (Number.isNaN(value) || value < min || value > max) errors[key as string] = `${label} must be between ${min} and ${max}.`;
    });
    return errors;
  };

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setSaveError(null);
    setSaveSuccess(null);
    const errors = validate(form);
    setFormErrors(errors);
    if (Object.keys(errors).length) {
      setSaveError("Please correct the highlighted fields.");
      return;
    }
    setSaveBusy(true);
    try {
      const res = await api<{ message: string }>("/resident/settings", {
        method: "PATCH",
        body: {
          full_name: form.full_name.trim(),
          mobile: form.mobile.trim() || null,
          household_name: form.household_name.trim(),
          address: form.address.trim(),
          tariff_rate: Number(form.tariff_rate),
          monthly_budget: Number(form.monthly_budget),
          wastage_power_threshold_w: Number(form.wastage_power_threshold_w),
          wastage_duration_seconds: Number(form.wastage_duration_seconds),
          occupancy_timeout_seconds: Number(form.occupancy_timeout_seconds),
          high_power_threshold_w: Number(form.high_power_threshold_w),
          baseline_exempt_w: Number(form.baseline_exempt_w),
          night_start_hour: Number(form.night_start_hour),
          night_end_hour: Number(form.night_end_hour),
          notify_in_app: form.notify_in_app,
          notify_email: form.notify_email,
          privacy_share_analytics: form.privacy_share_analytics,
        },
      });
      setSaveSuccess(res.message || "Settings saved.");
      await refreshUser();
      await reload(true);
    } catch (err) {
      setSaveError((err as ApiError).detail || "Could not save settings.");
    } finally {
      setSaveBusy(false);
    }
  };

  const changePassword = async () => {
    setPwError(null);
    setPwSuccess(null);
    const errors: Record<string, string> = {};
    if (!pw.current) errors.current = "Enter your current password.";
    if (pw.next.length < 8 || !/[A-Z]/.test(pw.next) || !/[a-z]/.test(pw.next) || !/\d/.test(pw.next) || !/[^A-Za-z0-9]/.test(pw.next)) errors.next = "Use 8+ characters with upper, lower, number and special character.";
    if (pw.next !== pw.confirm) errors.confirm = "Passwords do not match.";
    setPwErrors(errors);
    if (Object.keys(errors).length) return;
    setPwBusy(true);
    try {
      const res = await api<{ message: string }>("/resident/change-password", { method: "POST", body: { current_password: pw.current, new_password: pw.next, confirm_password: pw.confirm } });
      setPwSuccess(res.message);
      setPw({ current: "", next: "", confirm: "" });
      setTimeout(async () => {
        await logout();
        navigate("/login", { replace: true, state: { email: user?.email, notice: "Password changed successfully. Please sign in with your new password." } });
      }, 1800);
    } catch (err) {
      setPwError((err as ApiError).detail || "Could not change password.");
    } finally {
      setPwBusy(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl font-semibold text-paper">Settings</h1>
        <Alert tone="crit" title="Could not load settings">{error.detail}</Alert>
        <Button variant="secondary" onClick={() => void reload()}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="animate-fadeUp space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-paper sm:text-[28px]">Settings</h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">Manage your personal profile, household information, energy preferences, notification choices and password. You cannot change your account role — resident accounts never have host access.</p>
        </div>
        <Button variant="danger" size="sm" icon={LogOut} onClick={() => void handleLogout()}>Logout</Button>
      </div>

      {loading && !form ? (
        <div className="space-y-4">{[...Array(3)].map((_, i) => <div key={i} className="skeleton h-40 w-full" />)}</div>
      ) : !form || !data ? null : (
        <form onSubmit={save} noValidate className="grid gap-5 xl:grid-cols-2">
          <div className="space-y-5">
            <SectionCard
              title={<span className="inline-flex items-center gap-2"><UserRound size={16} className="text-cyan" /> Personal profile</span>}
              subtitle="Your name and mobile number. Your email address is used for sign-in and OTP verification."
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Full name" htmlFor="set-name" error={formErrors.full_name}>
                  <Input id="set-name" value={form.full_name} error={Boolean(formErrors.full_name)} onChange={(e) => set("full_name", e.target.value)} />
                </Field>
                <Field label="Mobile number" htmlFor="set-mobile" error={formErrors.mobile}>
                  <Input id="set-mobile" value={form.mobile} error={Boolean(formErrors.mobile)} onChange={(e) => set("mobile", e.target.value)} />
                </Field>
                <Field label="Email address" htmlFor="set-email" hint="Contact the host if you need to change your sign-in email.">
                  <Input id="set-email" value={data.profile.email} disabled readOnly className="opacity-70" />
                </Field>
                <Field label="Account role">
                  <Input value="Resident" disabled readOnly className="opacity-70" />
                </Field>
              </div>
            </SectionCard>

            <SectionCard
              title={<span className="inline-flex items-center gap-2"><Building2 size={16} className="text-cyan" /> Household information</span>}
              subtitle="Name and address shown on your dashboard and reports. Household names must be unique."
            >
              <div className="grid gap-4">
                <Field label="Household name" htmlFor="set-household" error={formErrors.household_name}>
                  <Input id="set-household" value={form.household_name} error={Boolean(formErrors.household_name)} onChange={(e) => set("household_name", e.target.value)} />
                </Field>
                <Field label="Address or location" htmlFor="set-address" error={formErrors.address}>
                  <Input id="set-address" value={form.address} error={Boolean(formErrors.address)} onChange={(e) => set("address", e.target.value)} />
                </Field>
              </div>
            </SectionCard>

            <SectionCard
              title={<span className="inline-flex items-center gap-2"><Bell size={16} className="text-cyan" /> Notification preferences</span>}
              subtitle="Choose how your household alerts are delivered. Simulated alerts are labelled DEMO DATA."
            >
              <div className="space-y-2.5">
                <Toggle checked={form.notify_in_app} onChange={(v) => set("notify_in_app", v)} label="In-app notifications (my account)" description="Show alerts in the notification centre and bell counter." />
                <Toggle checked={form.notify_email} onChange={(v) => set("notify_email", v)} label="Email notifications (my account)" description={data.email_delivery_configured ? "Send alert emails to your registered address." : "No email provider is configured on this server yet, so emails will be recorded as 'Email not configured'."} />
                <Toggle checked={form.privacy_share_analytics} onChange={(v) => set("privacy_share_analytics", v)} label="Privacy: allow anonymised usage analytics" description="Used only to improve the prototype. Individual readings are never shared outside the platform." />
                <div className="rounded-xl border border-ice/10 bg-void/40 px-3.5 py-3 text-xs text-muted">
                  Household-level alert settings (for all members, including members without accounts): in-app <span className="font-semibold text-paper">{data.notifications.household_in_app ? "on" : "off"}</span>, email <span className="font-semibold text-paper">{data.notifications.household_email ? "on" : "off"}</span>.
                </div>
              </div>
            </SectionCard>
          </div>

          <div className="space-y-5">
            <SectionCard
              title={<span className="inline-flex items-center gap-2"><SlidersHorizontal size={16} className="text-cyan" /> Energy preferences & thresholds</span>}
              subtitle="These values drive cost estimates, budget alerts and wastage detection for your household."
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={`Tariff rate (${data.energy.currency}/kWh)`} htmlFor="set-tariff" error={formErrors.tariff_rate}>
                  <Input id="set-tariff" type="number" step="0.01" min="0" max="100" value={form.tariff_rate} error={Boolean(formErrors.tariff_rate)} onChange={(e) => set("tariff_rate", e.target.value)} />
                </Field>
                <Field label={`Monthly budget (${data.energy.currency})`} htmlFor="set-budget" error={formErrors.monthly_budget}>
                  <Input id="set-budget" type="number" step="10" min="0" value={form.monthly_budget} error={Boolean(formErrors.monthly_budget)} onChange={(e) => set("monthly_budget", e.target.value)} />
                </Field>
                <Field label="Wastage power threshold (W)" htmlFor="set-wthr" error={formErrors.wastage_power_threshold_w} hint="Room allowance is added per room type (e.g. kitchen fridge).">
                  <Input id="set-wthr" type="number" step="1" min="5" max="20000" value={form.wastage_power_threshold_w} error={Boolean(formErrors.wastage_power_threshold_w)} onChange={(e) => set("wastage_power_threshold_w", e.target.value)} />
                </Field>
                <Field label="Wastage duration (seconds)" htmlFor="set-wdur" error={formErrors.wastage_duration_seconds} hint="How long the room must stay above threshold while unoccupied.">
                  <Input id="set-wdur" type="number" step="1" min="5" max="3600" value={form.wastage_duration_seconds} error={Boolean(formErrors.wastage_duration_seconds)} onChange={(e) => set("wastage_duration_seconds", e.target.value)} />
                </Field>
                <Field label="Occupancy timeout (seconds)" htmlFor="set-occ" error={formErrors.occupancy_timeout_seconds} hint="Time after the last PIR motion or BLE sighting before a room becomes uncertain, then unoccupied.">
                  <Input id="set-occ" type="number" step="1" min="10" max="3600" value={form.occupancy_timeout_seconds} error={Boolean(formErrors.occupancy_timeout_seconds)} onChange={(e) => set("occupancy_timeout_seconds", e.target.value)} />
                </Field>
                <Field label="High power alert threshold (W)" htmlFor="set-hthr" error={formErrors.high_power_threshold_w}>
                  <Input id="set-hthr" type="number" step="10" min="100" max="20000" value={form.high_power_threshold_w} error={Boolean(formErrors.high_power_threshold_w)} onChange={(e) => set("high_power_threshold_w", e.target.value)} />
                </Field>
                <Field label="Baseline exemption (W)" htmlFor="set-base" error={formErrors.baseline_exempt_w} hint="Always-on load (e.g. router, fridge) ignored before comparing against threshold.">
                  <Input id="set-base" type="number" step="1" min="0" max="5000" value={form.baseline_exempt_w} error={Boolean(formErrors.baseline_exempt_w)} onChange={(e) => set("baseline_exempt_w", e.target.value)} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Night starts (hour)" htmlFor="set-night-s">
                    <select id="set-night-s" className="field" value={form.night_start_hour} onChange={(e) => set("night_start_hour", e.target.value)}>
                      {HOURS.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                    </select>
                  </Field>
                  <Field label="Night ends (hour)" htmlFor="set-night-e">
                    <select id="set-night-e" className="field" value={form.night_end_hour} onChange={(e) => set("night_end_hour", e.target.value)}>
                      {HOURS.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
                    </select>
                  </Field>
                </div>
              </div>

              {saveError && <Alert tone="crit" title="Settings not saved" className="mt-4">{saveError}</Alert>}
              {saveSuccess && <Alert tone="ok" title="Saved" className="mt-4">{saveSuccess}</Alert>}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button type="submit" icon={Save} loading={saveBusy}>{saveBusy ? "Saving…" : "Save settings"}</Button>
                <Button type="button" variant="ghost" onClick={() => { setForm(toForm(data)); setFormErrors({}); setSaveError(null); setSaveSuccess(null); }}>Reset changes</Button>
              </div>
            </SectionCard>

            <SectionCard
              title={<span className="inline-flex items-center gap-2"><KeyRound size={16} className="text-cyan" /> Change password</span>}
              subtitle="Changing your password signs out every active session, including this one."
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Current password" htmlFor="pw-current" error={pwErrors.current}>
                  <PasswordInput id="pw-current" autoComplete="current-password" value={pw.current} error={Boolean(pwErrors.current)} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
                </Field>
                <div className="hidden sm:block" />
                <Field label="New password" htmlFor="pw-next" error={pwErrors.next} hint="8+ characters with uppercase, lowercase, number and special character.">
                  <PasswordInput id="pw-next" autoComplete="new-password" value={pw.next} error={Boolean(pwErrors.next)} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
                </Field>
                <Field label="Confirm new password" htmlFor="pw-confirm" error={pwErrors.confirm}>
                  <PasswordInput id="pw-confirm" autoComplete="new-password" value={pw.confirm} error={Boolean(pwErrors.confirm)} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
                </Field>
              </div>
              {pwError && <Alert tone="crit" title="Password not changed" className="mt-4">{pwError}</Alert>}
              {pwSuccess && <Alert tone="ok" title="Password changed" className="mt-4">{pwSuccess} Signing you out…</Alert>}
              <div className="mt-4">
                <Button type="button" variant="secondary" icon={Lock} loading={pwBusy} onClick={() => void changePassword()}>{pwBusy ? "Updating password…" : "Update password"}</Button>
              </div>
            </SectionCard>

            <SectionCard title={<span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-cyan" /> Account security</span>}>
              <div className="grid gap-2 text-xs text-muted sm:grid-cols-2">
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider">Email verification</p><p className="mt-1 font-medium text-ok">Verified</p></div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider">Role</p><p className="mt-1 font-medium text-paper">Resident (cannot be self-changed)</p></div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider">Password hashing</p><p className="mt-1 font-medium text-paper">Argon2id</p></div>
                <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider">Session</p><p className="mt-1 font-medium text-paper">Short-lived access token + rotating refresh session</p></div>
              </div>
            </SectionCard>
          </div>
        </form>
      )}
    </div>
  );
}
