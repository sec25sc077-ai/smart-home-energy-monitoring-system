import { ArrowLeft, Clock, KeyRound, Lock, Mail, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthShell from "../../components/AuthShell";
import OtpInput from "../../components/OtpInput";
import { Alert, Button, Field, Input, PasswordInput } from "../../components/ui";
import { RegistrationOtpResult, useAuth } from "../../context/AuthContext";
import { api, ApiError } from "../../lib/api";
import { fmtCountdown } from "../../lib/format";

export default function HostLoginPage() {
  const { hostLogin, hostVerifyOtp, user, ready } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = ((location.state || {}) as { from?: string }).from;

  const [step, setStep] = useState<"password" | "otp">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState("");
  const [otpInfo, setOtpInfo] = useState<RegistrationOtpResult | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ email?: string; password?: string; code?: string }>({});
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendIn, setResendIn] = useState(60);
  const [expiresIn, setExpiresIn] = useState(300);

  useEffect(() => {
    if (ready && user?.role === "host") navigate(from && from.startsWith("/host") ? from : "/host", { replace: true });
  }, [ready, user, navigate, from]);

  useEffect(() => {
    if (step !== "otp") return;
    const timer = setInterval(() => {
      setResendIn((v) => Math.max(v - 1, 0));
      setExpiresIn((v) => Math.max(v - 1, 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const next: { email?: string; password?: string } = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter the authorised host email address.";
    if (!password) next.password = "Enter the host password.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      const res = await hostLogin(email.trim().toLowerCase(), password);
      setChallenge(res.challenge || "");
      setOtpInfo(res);
      setCode("");
      setResendIn(res.resend_after || 60);
      setExpiresIn(res.expires_in || 300);
      setStep("otp");
    } catch (err) {
      setError((err as ApiError).detail || "Host sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const submitOtp = async (event?: FormEvent, value?: string) => {
    event?.preventDefault();
    const otpValue = value ?? code;
    if (otpValue.length !== 6) {
      setErrors({ code: "Enter the complete six-digit verification code." });
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      await hostVerifyOtp(challenge, otpValue);
      navigate(from && from.startsWith("/host") ? from : "/host", { replace: true });
    } catch (err) {
      setError((err as ApiError).detail || "Host verification failed.");
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (resendIn > 0 || !challenge) return;
    setResending(true);
    setError(null);
    try {
      const res = await api<RegistrationOtpResult>("/auth/host/resend-otp", { method: "POST", body: { challenge } });
      setOtpInfo(res);
      setCode("");
      setResendIn(res.resend_after || 60);
      setExpiresIn(res.expires_in || 300);
    } catch (err) {
      setError((err as ApiError).detail || "Could not resend the host code.");
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShell
      variant="host"
      title={step === "password" ? "Host owner sign in" : "Host verification code"}
      subtitle={
        step === "password" ? (
          "Restricted administration portal for the project owner. Password plus email OTP is required."
        ) : (
          <>
            A six-digit code was sent to the configured owner email <span className="font-semibold text-paper">{otpInfo?.email_masked}</span>.
          </>
        )
      }
      footer={
        <>
          <Link to="/login" className="inline-flex items-center gap-1 font-medium text-muted hover:text-ice">
            <ArrowLeft size={13} /> Resident sign in
          </Link>
          <span className="mx-2 text-muted/40">·</span>
          <Link to="/" className="font-medium text-muted hover:text-ice">
            Home
          </Link>
        </>
      }
    >
      {step === "password" ? (
        <form onSubmit={submitPassword} noValidate className="space-y-4">
          <Alert tone="cyan" title="Owner-only portal">
            There is no public host registration. Host access is created on the server from environment variables, and every host action is recorded in the audit log.
          </Alert>
          {error && <Alert tone="crit" title="Access denied">{error}</Alert>}
          <Field label="Host email address" htmlFor="host-email" error={errors.email}>
            <div className="relative">
              <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <Input id="host-email" type="email" autoComplete="username" placeholder="owner@example.com" value={email} error={Boolean(errors.email)} onChange={(e) => setEmail(e.target.value)} className="pl-10" />
            </div>
          </Field>
          <Field label="Password" htmlFor="host-password" error={errors.password}>
            <div className="relative">
              <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 text-muted" />
              <PasswordInput id="host-password" autoComplete="current-password" placeholder="Host password" value={password} error={Boolean(errors.password)} onChange={(e) => setPassword(e.target.value)} className="pl-10" />
            </div>
          </Field>
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted"><ShieldCheck size={13} className="text-cyan" /> Password + email OTP required</span>
            <Link to="/forgot-password" className="font-medium text-ice hover:text-cyan">Forgot password?</Link>
          </div>
          <Button type="submit" loading={busy} className="w-full" icon={ShieldCheck}>
            {busy ? "Checking credentials…" : "Continue to email verification"}
          </Button>
        </form>
      ) : (
        <form onSubmit={submitOtp} className="space-y-5" noValidate>
          {otpInfo?.delivery === "failed" && (
            <Alert tone="crit" title="Email delivery failed">
              {otpInfo.message}
              {otpInfo.delivery_error && <p className="mt-1 text-xs text-muted">Reason: {otpInfo.delivery_error}</p>}
            </Alert>
          )}
          {otpInfo?.delivery === "dev_logged" && otpInfo.dev_code && (
            <div className="rounded-xl border border-dashed border-cyan/40 bg-cyan/[0.06] p-3.5 text-xs leading-relaxed text-muted">
              <p className="font-semibold uppercase tracking-wider text-cyan">Development email testing mode</p>
              <p className="mt-1">No email provider is configured, so the host code was written to the server log. This is never shown when email is configured or in production.</p>
              <p className="mt-2 font-mono text-xl font-semibold tracking-[0.35em] text-paper">{otpInfo.dev_code}</p>
            </div>
          )}
          {error && <Alert tone="crit" title="Verification failed">{error}</Alert>}
          <OtpInput value={code} onChange={(v) => { setCode(v); if (errors.code) setErrors({}); }} disabled={busy} error={Boolean(errors.code)} />
          {errors.code && <p className="text-center text-xs font-medium text-crit">{errors.code}</p>}
          <div className="flex items-center justify-between text-xs text-muted">
            <span className="inline-flex items-center gap-1.5"><Clock size={13} className={expiresIn <= 60 ? "text-warn" : "text-cyan"} /> {expiresIn > 0 ? <>Expires in <span className="font-mono text-paper">{fmtCountdown(expiresIn)}</span></> : "Code expired"}</span>
            <Button type="button" variant="ghost" size="sm" icon={RefreshCw} loading={resending} disabled={resendIn > 0} onClick={() => void resend()}>
              {resendIn > 0 ? `Resend in ${fmtCountdown(resendIn)}` : "Resend code"}
            </Button>
          </div>
          <Button type="submit" loading={busy} disabled={code.length !== 6} className="w-full" icon={KeyRound}>
            {busy ? "Verifying host code…" : "Verify and enter Host Console"}
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => { setStep("password"); setError(null); setPassword(""); }}>
            Start again
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
