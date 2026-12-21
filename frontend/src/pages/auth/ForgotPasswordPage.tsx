import { ArrowRight, KeyRound, Mail } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthShell from "../../components/AuthShell";
import { Alert, Button, Field, Input } from "../../components/ui";
import { api, ApiError } from "../../lib/api";

interface ForgotResponse {
  message: string;
  otp_required?: boolean;
  delivery?: string;
  expires_in?: number;
  resend_after?: number;
  dev_code?: string | null;
  email_masked?: string;
}

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [result, setResult] = useState<ForgotResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setServerError(null);
    const trimmed = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError("Enter a valid email address.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await api<ForgotResponse>("/auth/forgot-password", { method: "POST", body: { email: trimmed } });
      setResult(res);
    } catch (err) {
      setServerError((err as ApiError).detail || "Could not process the request. Try again shortly.");
    } finally {
      setBusy(false);
    }
  };

  const continueToReset = () => {
    if (!result) return;
    navigate("/reset-password", {
      state: {
        email: email.trim().toLowerCase(),
        email_masked: result.email_masked,
        message: result.message,
        delivery: result.delivery,
        expires_in: result.expires_in,
        resend_after: result.resend_after,
        dev_code: result.dev_code,
      },
    });
  };

  return (
    <AuthShell
      title="Forgot your password?"
      subtitle="We will email a six-digit reset code to your registered address. The code expires in 5 minutes."
      footer={
        <>
          Remembered it?{" "}
          <Link to="/login" className="font-semibold text-cyan hover:text-ice">
            Back to sign in
          </Link>
          <span className="mx-2 text-muted/40">·</span>
          <Link to="/host/login" className="font-medium text-muted hover:text-ice">
            Host login
          </Link>
        </>
      }
    >
      {result ? (
        <div className="space-y-4">
          <Alert tone={result.delivery === "failed" ? "crit" : "ok"} title={result.delivery === "failed" ? "Email delivery failed" : "Check your email"}>
            {result.message}
          </Alert>
          {result.dev_code && (
            <div className="rounded-xl border border-dashed border-cyan/40 bg-cyan/[0.06] p-3.5 text-xs text-muted">
              <span className="font-semibold text-cyan">Development email testing mode:</span> the code was written to the server log. Code: <span className="font-mono text-base tracking-[0.3em] text-paper">{result.dev_code}</span>
            </div>
          )}
          <Button type="button" onClick={continueToReset} className="w-full" icon={ArrowRight}>
            Enter reset code
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => setResult(null)}>
            Use a different email
          </Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {serverError && <Alert tone="crit" title="Request failed">{serverError}</Alert>}
          <Field label="Registered email address" htmlFor="forgot-email" error={error} hint="For privacy, the same response is shown whether or not an account exists.">
            <div className="relative">
              <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <Input id="forgot-email" type="email" autoComplete="email" placeholder="you@example.com" value={email} error={Boolean(error)} onChange={(e) => setEmail(e.target.value)} className="pl-10" />
            </div>
          </Field>
          <Button type="submit" loading={busy} className="w-full" icon={KeyRound}>
            {busy ? "Sending reset code…" : "Send reset code"}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
