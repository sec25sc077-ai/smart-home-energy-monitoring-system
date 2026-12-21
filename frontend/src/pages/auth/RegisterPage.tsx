import { Check, Home, Lock, Mail, MapPin, Phone, UserRound, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthShell from "../../components/AuthShell";
import { Alert, Button, Field, Input, PasswordInput, Textarea } from "../../components/ui";
import { RegistrationOtpResult } from "../../context/AuthContext";
import { api, ApiError } from "../../lib/api";

const MOBILE_RE = /^\+?[1-9]\d{9,14}$/;

function passwordChecks(password: string) {
  return [
    { label: "At least 8 characters", ok: password.length >= 8 },
    { label: "Uppercase letter", ok: /[A-Z]/.test(password) },
    { label: "Lowercase letter", ok: /[a-z]/.test(password) },
    { label: "Number", ok: /\d/.test(password) },
    { label: "Special character", ok: /[^A-Za-z0-9]/.test(password) },
  ];
}

export default function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    mobile: "",
    password: "",
    confirm_password: "",
    household_name: "",
    address: "",
    agree_terms: false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checks = useMemo(() => passwordChecks(form.password), [form.password]);
  const passwordValid = checks.every((c) => c.ok);

  const set = (key: keyof typeof form, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: "" }));
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (form.full_name.trim().length < 2) next.full_name = "Enter your full name (at least 2 characters).";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) next.email = "Enter a valid email address.";
    const mobile = form.mobile.replace(/[\s\-()]/g, "");
    if (!MOBILE_RE.test(mobile)) next.mobile = "Enter a valid mobile number (10–15 digits, optional leading +).";
    if (!passwordValid) next.password = "Password does not meet the security requirements listed below.";
    if (form.confirm_password !== form.password) next.confirm_password = "Password and confirm password do not match.";
    if (form.household_name.trim().length < 2) next.household_name = "Enter your household name.";
    if (form.address.trim().length < 5) next.address = "Enter your address or location (at least 5 characters).";
    if (!form.agree_terms) next.agree_terms = "You must agree to the Terms of Service and Privacy Policy.";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setServerError(null);
    if (!validate()) return;
    setBusy(true);
    try {
      const res = await api<RegistrationOtpResult>("/auth/register", {
        method: "POST",
        body: { ...form, full_name: form.full_name.trim(), email: form.email.trim().toLowerCase(), household_name: form.household_name.trim(), address: form.address.trim() },
      });
      navigate("/verify-otp", {
        state: {
          email: res.email,
          email_masked: res.email_masked,
          message: res.message,
          delivery: res.delivery,
          delivery_error: res.delivery_error,
          expires_in: res.expires_in,
          resend_after: res.resend_after,
          dev_code: res.dev_code,
        },
      });
    } catch (err) {
      const apiError = err as ApiError;
      setServerError(apiError.detail || "Registration failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Create your household account"
      subtitle="Register your home, verify your email with a one-time code and start monitoring energy."
      footer={
        <>
          Already registered?{" "}
          <Link to="/login" className="font-semibold text-cyan hover:text-ice">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {serverError && (
          <Alert tone="crit" title="Registration failed">
            {serverError}
          </Alert>
        )}

        <Field label="Full name" htmlFor="reg-name" error={errors.full_name}>
          <div className="relative">
            <UserRound size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <Input id="reg-name" placeholder="e.g. Priya Raman" autoComplete="name" value={form.full_name} error={Boolean(errors.full_name)} onChange={(e) => set("full_name", e.target.value)} className="pl-10" />
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email address" htmlFor="reg-email" error={errors.email}>
            <div className="relative">
              <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <Input id="reg-email" type="email" placeholder="you@example.com" autoComplete="email" value={form.email} error={Boolean(errors.email)} onChange={(e) => set("email", e.target.value)} className="pl-10" />
            </div>
          </Field>
          <Field label="Mobile number" htmlFor="reg-mobile" error={errors.mobile}>
            <div className="relative">
              <Phone size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <Input id="reg-mobile" type="tel" placeholder="9876543210" autoComplete="tel" value={form.mobile} error={Boolean(errors.mobile)} onChange={(e) => set("mobile", e.target.value)} className="pl-10" />
            </div>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Password" htmlFor="reg-password" error={errors.password}>
            <PasswordInput id="reg-password" placeholder="Create a strong password" autoComplete="new-password" value={form.password} error={Boolean(errors.password)} onChange={(e) => set("password", e.target.value)} />
          </Field>
          <Field label="Confirm password" htmlFor="reg-confirm" error={errors.confirm_password}>
            <PasswordInput id="reg-confirm" placeholder="Repeat your password" autoComplete="new-password" value={form.confirm_password} error={Boolean(errors.confirm_password)} onChange={(e) => set("confirm_password", e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-ice/10 bg-void/40 p-3 text-[11px] sm:grid-cols-3">
          {checks.map((check) => (
            <span key={check.label} className={check.ok ? "inline-flex items-center gap-1 text-ok" : "inline-flex items-center gap-1 text-muted"}>
              {check.ok ? <Check size={12} /> : <X size={12} />} {check.label}
            </span>
          ))}
        </div>

        <Field label="Household name" htmlFor="reg-household" error={errors.household_name} hint="Shown on your dashboard and in alerts. It must be unique.">
          <div className="relative">
            <Home size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <Input id="reg-household" placeholder="e.g. Raman Family Home" value={form.household_name} error={Boolean(errors.household_name)} onChange={(e) => set("household_name", e.target.value)} className="pl-10" />
          </div>
        </Field>

        <Field label="Address or location" htmlFor="reg-address" error={errors.address}>
          <div className="relative">
            <MapPin size={16} className="pointer-events-none absolute left-3.5 top-3.5 text-muted" />
            <Textarea id="reg-address" placeholder="House number, street, city" value={form.address} onChange={(e) => set("address", e.target.value)} className="min-h-[80px] pl-10" />
          </div>
        </Field>

        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-muted">
            <input type="checkbox" checked={form.agree_terms} onChange={(e) => set("agree_terms", e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-ice/30 bg-void accent-electric" />
            <span>
              I agree to the <span className="font-medium text-ice">Terms of Service</span> and <span className="font-medium text-ice">Privacy Policy</span>. I understand that simulated data is labelled DEMO DATA and that energy-saving estimates are not guarantees.
            </span>
          </label>
          {errors.agree_terms && <p className="mt-1.5 text-xs font-medium text-crit">{errors.agree_terms}</p>}
        </div>

        <Button type="submit" loading={busy} className="w-full" icon={Lock}>
          {busy ? "Creating account…" : "Register and send email OTP"}
        </Button>
        <p className="text-center text-[11px] leading-relaxed text-muted/80">
          After registration we email a six-digit verification code. It expires in 5 minutes and allows 5 attempts.
        </p>
      </form>
    </AuthShell>
  );
}
