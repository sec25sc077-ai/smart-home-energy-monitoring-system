import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Globe2, MailCheck, ShieldCheck } from "lucide-react";
import { ErrorNote } from "../components/ui";
import { api, ENDPOINTS } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { User } from "../lib/types";

interface AuthMessage {
  message: string;
  delivery?: string | null;
  dev_code?: string | null;
}

interface SessionResponse {
  token?: string | null;
  user: User;
  expires_in: number;
  mfa_required?: boolean;
  challenge?: string | null;
}

export default function RegisterPage() {
  const { adoptSession } = useAuth();
  const navigate = useNavigate();
  const [stage, setStage] = useState<"details" | "code">("details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Create account · Global TrustNet";
  }, []);

  const requestAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api<AuthMessage>(ENDPOINTS.register, {
        method: "POST",
        body: { email, name, password },
      });
      setNotice(response.message);
      setDevCode(response.dev_code ?? null);
      if (response.delivery === "failed") {
        setError("The verification email could not be delivered. Try resending in a moment.");
      }
      setStage("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the account");
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api<SessionResponse>(ENDPOINTS.verifyEmail, {
        method: "POST",
        body: { email, code: code.trim() },
      });
      if (response.mfa_required) {
        navigate("/login", { replace: true });
        return;
      }
      adoptSession(response);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await api<AuthMessage>(ENDPOINTS.resendCode, {
        method: "POST",
        body: { email, purpose: "email_verify" },
      });
      setNotice(response.message);
      setDevCode(response.dev_code ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend the code");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative grid min-h-screen place-items-center px-5 py-10">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-70" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-radial-fade" />

      <div className="relative w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-neon/30 bg-neon/10">
            <Globe2 className="h-5 w-5 text-neon" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold tracking-[0.2em] text-paper">GLOBAL TRUSTNET</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-mist">account access</p>
          </div>
        </div>

        <div className="glass p-6 sm:p-7">
          <div className="flex items-center gap-2 text-neon">
            {stage === "details" ? <ShieldCheck className="h-4 w-4" /> : <MailCheck className="h-4 w-4" />}
            <span className="font-mono text-[10px] uppercase tracking-[0.24em]">
              {stage === "details" ? "new account" : "email verification"}
            </span>
          </div>
          <h1 className="mt-3 font-display text-xl font-medium text-paper">
            {stage === "details" ? "Request access" : "Enter your code"}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-mist">
            {stage === "details"
              ? "Self sign-up creates an investigator account (analyst permissions) and must verify its email address before signing in. Host accounts are issued by the platform operator."
              : `We sent a 6-digit code to ${email}. It expires shortly and works once.`}
          </p>

          {stage === "details" ? (
            <form onSubmit={requestAccount} className="mt-6 space-y-4">
              <div>
                <label className="label" htmlFor="name">full name</label>
                <input
                  id="name"
                  className="field mt-1.5"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="name"
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="email">email</label>
                <input
                  id="email"
                  type="email"
                  className="field mt-1.5"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="password">password</label>
                <input
                  id="password"
                  type="password"
                  className="field mt-1.5"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={10}
                  required
                />
                <p className="mt-1.5 text-[10px] text-mist">At least 10 characters.</p>
              </div>
              {error && <ErrorNote message={error} />}
              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-neon px-4 py-2.5 text-sm font-medium text-void shadow-[0_0_24px_-8px_rgba(57,255,136,0.8)] transition hover:bg-[#5affa0] disabled:opacity-50"
              >
                {busy ? "Creating account…" : "Create account"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={verifyCode} className="mt-6 space-y-4">
              <div>
                <label className="label" htmlFor="code">verification code</label>
                <input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  className="field mt-1.5 text-center font-mono text-lg tracking-[0.4em]"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  required
                />
              </div>
              {notice && <p className="text-[10px] leading-relaxed text-mist">{notice}</p>}
              {devCode && (
                <p className="rounded-md border border-amber/20 bg-amber/[0.05] px-2.5 py-1.5 font-mono text-[10px] text-amber/90">
                  development mode · code {devCode}
                </p>
              )}
              {error && <ErrorNote message={error} />}
              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-neon px-4 py-2.5 text-sm font-medium text-void transition hover:bg-[#5affa0] disabled:opacity-50"
              >
                {busy ? "Verifying…" : "Verify and sign in"}
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={resend}
                disabled={busy}
                className="w-full font-mono text-[9px] uppercase tracking-[0.18em] text-mist hover:text-neon disabled:opacity-50"
              >
                resend code
              </button>
            </form>
          )}

          <div className="mt-5 flex items-center justify-between border-t border-white/[0.07] pt-3 font-mono text-[9px] uppercase tracking-[0.14em] text-mist">
            <Link to="/login" className="hover:text-neon">back to sign in</Link>
            <Link to="/forgot-password" className="hover:text-neon">forgot password</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
