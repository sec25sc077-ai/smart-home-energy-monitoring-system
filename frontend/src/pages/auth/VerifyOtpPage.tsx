import { AlertTriangle, CheckCircle2, Clock, MailCheck, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthShell from "../../components/AuthShell";
import OtpInput from "../../components/OtpInput";
import { Alert, Button, DemoBadge } from "../../components/ui";
import { RegistrationOtpResult } from "../../context/AuthContext";
import { api, ApiError } from "../../lib/api";
import { maskEmail } from "../../lib/format";

interface OtpState {
  email: string;
  email_masked?: string;
  message?: string;
  delivery?: string;
  delivery_error?: string | null;
  expires_in?: number;
  resend_after?: number;
  dev_code?: string | null;
  purpose?: "register" | "password_reset";
}

function fmtCountdown(seconds: number): string {
  const s = Math.max(seconds, 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function VerifyOtpPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state || null) as OtpState | null;
  const stored = useMemo<OtpState | null>(() => {
    try {
      const raw = sessionStorage.getItem("ww.otp");
      return raw ? (JSON.parse(raw) as OtpState) : null;
    } catch {
      return null;
    }
  }, []);
  const initial = navState?.email ? navState : stored;
  const [otpState, setOtpState] = useState<OtpState | null>(initial);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(initial?.message || null);
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendIn, setResendIn] = useState(initial?.resend_after ?? 60);
  const [expiresIn, setExpiresIn] = useState(initial?.expires_in ?? 300);
  const [shake, setShake] = useState(0);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (otpState?.email) {
      try {
        sessionStorage.setItem("ww.otp", JSON.stringify(otpState));
      } catch {
        /* ignore */
      }
    }
  }, [otpState]);

  useEffect(() => {
    const timer = setInterval(() => {
      setResendIn((v) => Math.max(v - 1, 0));
      setExpiresIn((v) => Math.max(v - 1, 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => () => {
    if (redirectTimer.current) clearTimeout(redirectTimer.current);
  }, []);

  const purpose = otpState?.purpose || "register";

  const verify = useCallback(
    async (value: string) => {
      if (!otpState?.email) return;
      if (value.length !== 6) {
        setError("Enter the complete six-digit verification code.");
        setShake((s) => s + 1);
        return;
      }
      setBusy(true);
      setError(null);
      setInfo(null);
      try {
        if (purpose === "register") {
          const res = await api<{ message: string; verified: boolean; already_verified?: boolean }>("/auth/verify-otp", { method: "POST", body: { email: otpState.email, code: value } });
          setSuccess(true);
          setInfo(res.message);
          try {
            sessionStorage.removeItem("ww.otp");
          } catch {
            /* ignore */
          }
          redirectTimer.current = setTimeout(() => navigate("/login", { replace: true, state: { email: otpState.email, verified: true } }), 2200);
        } else {
          navigate("/reset-password", { replace: true, state: { email: otpState.email, code: value } });
        }
      } catch (err) {
        const apiError = err as ApiError;
        setError(apiError.detail || "Verification failed. Please try again.");
        setCode("");
        setShake((s) => s + 1);
      } finally {
        setBusy(false);
      }
    },
    [navigate, otpState, purpose]
  );

  const resend = async () => {
    if (!otpState?.email || resendIn > 0) return;
    setResending(true);
    setError(null);
    setInfo(null);
    try {
      const res = await api<RegistrationOtpResult>("/auth/resend-otp", { method: "POST", body: { email: otpState.email, purpose } });
      const next: OtpState = {
        ...otpState,
        message: res.message,
        delivery: res.delivery,
        delivery_error: res.delivery_error,
        expires_in: res.expires_in,
        resend_after: res.resend_after,
        dev_code: res.dev_code,
      };
      setOtpState(next);
      setInfo(res.message);
      setResendIn(res.resend_after);
      setExpiresIn(res.expires_in);
      setCode("");
      setSuccess(false);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.detail || "Could not resend the code. Try again shortly.");
    } finally {
      setResending(false);
    }
  };

  if (!otpState?.email) {
    return (
      <AuthShell title="Verify your email" subtitle="Start from registration so we know where to send your code.">
        <Alert tone="warn" title="No pending verification">
          We could not find an email address to verify. Please register again or sign in if your email is already verified.
        </Alert>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to="/register" className="btn-primary">Register</Link>
          <Link to="/login" className="btn-secondary">Sign in</Link>
        </div>
      </AuthShell>
    );
  }

  const expired = expiresIn <= 0 && !success;

  return (
    <AuthShell
      title={purpose === "register" ? "Verify your email address" : "Enter your reset code"}
      subtitle={
        <>
          {purpose === "register" ? "We sent a six-digit verification code to " : "We sent a six-digit password reset code to "}
          <span className="font-semibold text-paper">{otpState.email_masked || maskEmail(otpState.email)}</span>.
        </>
      }
      footer={
        <>
          Wrong email?{" "}
          <Link to={purpose === "register" ? "/register" : "/forgot-password"} className="font-semibold text-cyan hover:text-ice">
            {purpose === "register" ? "Register again" : "Send again"}
          </Link>
          <span className="mx-2 text-muted/40">·</span>
          <Link to="/login" className="font-medium text-muted hover:text-ice">
            Back to sign in
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        {success ? (
          <Alert tone="ok" title="Verified successfully">
            <span className="inline-flex items-center gap-2"><CheckCircle2 size={15} /> {info || "Your email is verified."}</span>
            <p className="mt-1 text-xs text-muted">Redirecting you to the sign-in page…</p>
          </Alert>
        ) : (
          <>
            {info && !error && (
              <Alert tone={otpState.delivery === "failed" ? "crit" : otpState.delivery === "dev_logged" ? "cyan" : "info"} title={otpState.delivery === "failed" ? "Email delivery failed" : undefined}>
                {info}
                {otpState.delivery === "failed" && otpState.delivery_error && <p className="mt-1 text-xs text-muted">Reason: {otpState.delivery_error}</p>}
              </Alert>
            )}

            {otpState.delivery === "dev_logged" && otpState.dev_code && (
              <div className="rounded-xl border border-dashed border-cyan/40 bg-cyan/[0.06] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan">
                    <AlertTriangle size={14} /> Development email testing mode
                  </span>
                  <DemoBadge />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  No email provider is configured on this server, so the code was written to the server log instead of an inbox. This box never appears when email delivery is configured or in production.
                </p>
                <p className="mt-2 font-mono text-xl font-semibold tracking-[0.35em] text-paper">{otpState.dev_code}</p>
              </div>
            )}

            {error && (
              <Alert tone="crit" title="Verification unsuccessful">
                {error}
              </Alert>
            )}

            <div key={shake}>
              <OtpInput value={code} onChange={(v) => { setCode(v); if (error) setError(null); }} disabled={busy || success} error={Boolean(error) || expired} onComplete={purpose === "password_reset" ? undefined : undefined} />
            </div>
            <div className="flex items-center justify-between text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Clock size={13} className={expiresIn <= 60 ? "text-warn" : "text-ice"} />
                {expired ? <span className="font-medium text-crit">Code expired — request a new code.</span> : <>Code expires in <span className="font-mono font-medium text-paper">{fmtCountdown(expiresIn)}</span></>}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} /> Max 5 attempts
              </span>
            </div>

            <Button type="button" onClick={() => void verify(code)} loading={busy} disabled={code.length !== 6 || success || expired} className="w-full" icon={MailCheck}>
              {busy ? "Verifying code…" : purpose === "register" ? "Verify email" : "Verify code and continue"}
            </Button>

            <div className="flex flex-col items-center gap-1.5 text-center text-xs text-muted">
              <Button type="button" variant="ghost" size="sm" icon={RefreshCw} onClick={() => void resend()} loading={resending} disabled={resendIn > 0}>
                {resendIn > 0 ? `Resend code in ${fmtCountdown(resendIn)}` : "Resend code"}
              </Button>
              <p>Requesting a new code invalidates the previous one.</p>
            </div>
          </>
        )}
      </div>
    </AuthShell>
  );
}
