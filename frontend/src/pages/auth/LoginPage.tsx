import { AlertCircle, ArrowRight, CheckCircle2, Lock, Mail, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthShell from "../../components/AuthShell";
import { Alert, Button, Field, Input, PasswordInput } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import { ApiError } from "../../lib/api";

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state || {}) as { from?: string; email?: string; verified?: boolean; reset?: boolean; notice?: string };

  const [email, setEmail] = useState(state.email || "");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [isHostAccount, setIsHostAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    state.notice || (state.verified ? "Email verified successfully. Sign in with your email and password." : state.reset ? "Password reset successfully. Sign in with your new password." : null)
  );

  const validate = () => {
    const next: { email?: string; password?: string } = {};
    if (!email.trim()) next.email = "Email address is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = "Enter a valid email address.";
    if (!password) next.password = "Password is required.";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setServerError(null);
    setNeedsVerification(false);
    setIsHostAccount(false);
    if (!validate()) return;
    setBusy(true);
    try {
      await login(email.trim().toLowerCase(), password);
      navigate(state.from && state.from.startsWith("/app") ? state.from : "/app", { replace: true });
    } catch (err) {
      const apiError = err as ApiError;
      setServerError(apiError.detail || "Sign in failed. Please try again.");
      const lower = (apiError.detail || "").toLowerCase();
      if (apiError.status === 403 && lower.includes("not verified")) setNeedsVerification(true);
      if (apiError.status === 403 && lower.includes("host account")) setIsHostAccount(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Resident sign in"
      subtitle="Access your household energy dashboard, personal usage and alerts."
      footer={
        <>
          New household?{" "}
          <Link to="/register" className="font-semibold text-cyan hover:text-ice">
            Create an account
          </Link>
          <span className="mx-2 text-muted/40">·</span>
          <Link to="/host/login" className="inline-flex items-center gap-1 font-medium text-muted hover:text-ice">
            <ShieldCheck size={13} /> Host login
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {notice && (
          <Alert tone="ok" title="Success">
            {notice}
          </Alert>
        )}
        {serverError && (
          <Alert tone="crit" title="Could not sign in">
            {serverError}
            {needsVerification && (
              <div className="mt-2">
                <Link to="/verify-otp" state={{ email: email.trim().toLowerCase() }} className="btn-secondary btn-sm">
                  Verify email with OTP <ArrowRight size={14} />
                </Link>
              </div>
            )}
            {isHostAccount && (
              <div className="mt-2">
                <Link to="/host/login" className="btn-secondary btn-sm">
                  Go to Host Login <ArrowRight size={14} />
                </Link>
              </div>
            )}
          </Alert>
        )}

        <Field label="Email address" htmlFor="login-email" error={errors.email}>
          <div className="relative">
            <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <Input id="login-email" type="email" autoComplete="email" placeholder="you@example.com" value={email} error={Boolean(errors.email)} onChange={(e) => setEmail(e.target.value)} className="pl-10" />
          </div>
        </Field>

        <Field label="Password" htmlFor="login-password" error={errors.password}>
          <div className="relative">
            <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 z-10 -translate-y-1/2 text-muted" />
            <PasswordInput id="login-password" autoComplete="current-password" placeholder="Enter your password" value={password} error={Boolean(errors.password)} onChange={(e) => setPassword(e.target.value)} className="pl-10" />
          </div>
        </Field>

        <div className="flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 text-muted">
            <CheckCircle2 size={13} className="text-ok" /> Protected by email OTP verification at sign-up
          </span>
          <Link to="/forgot-password" className="font-medium text-ice hover:text-cyan">
            Forgot password?
          </Link>
        </div>

        <Button type="submit" loading={busy} className="w-full" icon={Lock}>
          {busy ? "Signing in…" : "Sign in securely"}
        </Button>

        <div className="flex items-start gap-2 rounded-xl border border-ice/10 bg-ice/[0.03] px-3.5 py-3 text-xs leading-relaxed text-muted">
          <AlertCircle size={15} className="mt-0.5 shrink-0 text-ice" />
          <span>
            Accounts lock temporarily after repeated failed attempts. Host accounts must use the{" "}
            <Link to="/host/login" className="font-medium text-ice hover:text-cyan">
              separate host login
            </Link>
            .
          </span>
        </div>
      </form>
    </AuthShell>
  );
}
