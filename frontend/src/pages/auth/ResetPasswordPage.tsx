import { Check, Clock, KeyRound, RefreshCw, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthShell from "../../components/AuthShell";
import OtpInput from "../../components/OtpInput";
import { Alert, Button, Field, Input, PasswordInput } from "../../components/ui";
import { RegistrationOtpResult } from "../../context/AuthContext";
import { api, ApiError } from "../../lib/api";
import { maskEmail } from "../../lib/format";

interface ResetState {
  email?: string;
  email_masked?: string;
  message?: string;
  delivery?: string;
  expires_in?: number;
  resend_after?: number;
  dev_code?: string | null;
  code?: string;
}

function checks(password: string) {
  return [
    { label: "8+ characters", ok: password.length >= 8 },
    { label: "Uppercase", ok: /[A-Z]/.test(password) },
    { label: "Lowercase", ok: /[a-z]/.test(password) },
    { label: "Number", ok: /\d/.test(password) },
    { label: "Special character", ok: /[^A-Za-z0-9]/.test(password) },
  ];
}

export default function ResetPasswordPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state || {}) as ResetState;
  const [email, setEmail] = useState(state.email || "");
  const [code, setCode] = useState(state.code && state.code.length === 6 ? state.code : "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(state.message || null);
  const [delivery, setDelivery] = useState<string | undefined>(state.delivery);
  const [devCode, setDevCode] = useState<string | null | undefined>(state.dev_code);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendIn, setResendIn] = useState(state.resend_after ?? 0);
  const [expiresIn, setExpiresIn] = useState(state.expires_in ?? 300);

  const pwChecks = useMemo(() => checks(password), [password]);
  const validPw = pwChecks.every((c) => c.ok);

  useEffect(() => {
    const timer = setInterval(() => {
      setResendIn((v) => Math.max(v - 1, 0));
      setExpiresIn((v) => Math.max(v - 1, 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setServerError(null);
    const next: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter your registered email address.";
    if (code.length !== 6) next.code = "Enter the six-digit code from your email.";
    if (!validPw) next.password = "Password does not meet the requirements.";
    if (password !== confirm) next.confirm = "Password and confirm password do not match.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await api("/auth/reset-password", {
        method: "POST",
        body: { email: email.trim().toLowerCase(), code, new_password: password, confirm_password: confirm },
      });
      navigate("/login", { replace: true, state: { email: email.trim().toLowerCase(), reset: true } });
    } catch (err) {
      setServerError((err as ApiError).detail || "Password reset failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!email || resendIn > 0) return;
    setResending(true);
    setServerError(null);
    try {
      const res = await api<RegistrationOtpResult>("/auth/resend-otp", { method: "POST", body: { email: email.trim().toLowerCase(), purpose: "password_reset" } });
      setInfo(res.message);
      setDelivery(res.delivery);
      setDevCode(res.dev_code);
      setResendIn(res.resend_after);
      setExpiresIn(res.expires_in);
      setCode("");
    } catch (err) {
      setServerError((err as ApiError).detail || "Could not resend the code. Try again shortly.");
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell
      title="Set a new password"
      subtitle={email ? <>Resetting the password for <span className="font-semibold text-paper">{state.email_masked || maskEmail(email)}</span>.</> : "Enter your email, the reset code and a new password."}
      footer={
        <>
          <Link to="/login" className="font-semibold text-cyan hover:text-ice">Back to sign in</Link>
          <span className="mx-2 text-muted/40">·</span>
          <Link to="/forgot-password" className="font-medium text-muted hover:text-ice">Request a new code</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {info && !serverError && <Alert tone={delivery === "failed" ? "crit" : "info"}>{info}</Alert>}
        {devCode && delivery === "dev_logged" && (
          <div className="rounded-xl border border-dashed border-cyan/40 bg-cyan/[0.06] p-3 text-xs text-muted">
            <span className="font-semibold text-cyan">Development email testing mode:</span> code written to the server log: <span className="font-mono text-base tracking-[0.3em] text-paper">{devCode}</span>
          </div>
        )}
        {serverError && <Alert tone="crit" title="Reset failed">{serverError}</Alert>}

        <Field label="Email address" htmlFor="reset-email" error={errors.email}>
          <Input id="reset-email" type="email" autoComplete="email" placeholder="you@example.com" value={email} error={Boolean(errors.email)} onChange={(e) => setEmail(e.target.value)} />
        </Field>

        <Field label="Six-digit reset code" error={errors.code || undefined}>
          <OtpInput value={code} onChange={(v) => { setCode(v); if (errors.code) setErrors((p) => ({ ...p, code: "" })); }} autoFocus={false} disabled={busy} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Clock size={13} className={expiresIn <= 60 ? "text-warn" : "text-ice"} />
              {expiresIn > 0 ? <>Code expires in <span className="font-mono font-medium text-paper">{Math.floor(expiresIn / 60)}:{String(expiresIn % 60).padStart(2, "0")}</span></> : <span className="text-crit">Code expired — resend a new code.</span>}
            </span>
            <Button type="button" variant="ghost" size="sm" icon={RefreshCw} loading={resending} disabled={resendIn > 0 || !email} onClick={() => void resend()}>
              {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
            </Button>
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="New password" htmlFor="reset-password" error={errors.password}>
            <PasswordInput id="reset-password" autoComplete="new-password" value={password} error={Boolean(errors.password)} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="Confirm new password" htmlFor="reset-confirm" error={errors.confirm}>
            <PasswordInput id="reset-confirm" autoComplete="new-password" value={confirm} error={Boolean(errors.confirm)} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-ice/10 bg-void/40 p-3 text-[11px] sm:grid-cols-3">
          {pwChecks.map((c) => (
            <span key={c.label} className={c.ok ? "inline-flex items-center gap-1 text-ok" : "inline-flex items-center gap-1 text-muted"}>
              {c.ok ? <Check size={12} /> : <X size={12} />} {c.label}
            </span>
          ))}
        </div>

        <Button type="submit" loading={busy} className="w-full" icon={KeyRound}>
          {busy ? "Resetting password…" : "Reset password"}
        </Button>
        <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted">
          <ShieldCheck size={13} className="text-ice" /> Resetting your password signs out all existing sessions.
        </p>
      </form>
    </AuthShell>
  );
}
