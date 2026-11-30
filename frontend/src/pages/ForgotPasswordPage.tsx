import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Globe2, KeyRound, MailCheck } from "lucide-react";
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
}

export default function ForgotPasswordPage() {
  const { adoptSession } = useAuth();
  const navigate = useNavigate();
  const [stage, setStage] = useState<"email" | "reset">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Reset password · Global TrustNet";
  }, []);

  const requestCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api<AuthMessage>(ENDPOINTS.forgotPassword, {
        method: "POST",
        body: { email },
      });
      setNotice(response.message);
      setDevCode(response.dev_code ?? null);
      setStage("reset");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the reset");
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await api<SessionResponse>(ENDPOINTS.resetPassword, {
        method: "POST",
        body: { email, code: code.trim(), new_password: password },
      });
      adoptSession(response);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset the password");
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
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-mist">account recovery</p>
          </div>
        </div>

        <div className="glass p-6 sm:p-7">
          <div className="flex items-center gap-2 text-neon">
            {stage === "email" ? <KeyRound className="h-4 w-4" /> : <MailCheck className="h-4 w-4" />}
            <span className="font-mono text-[10px] uppercase tracking-[0.24em]">
              {stage === "email" ? "reset password" : "enter code"}
            </span>
          </div>
          <h1 className="mt-3 font-display text-xl font-medium text-paper">
            {stage === "email" ? "Forgot your password?" : "Set a new password"}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-mist">
            {stage === "email"
              ? "Enter your account email and we will send a single-use code to reset it."
              : `Enter the code sent to ${email} together with your new password.`}
          </p>

          {stage === "email" ? (
            <form onSubmit={requestCode} className="mt-6 space-y-4">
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
              {error && <ErrorNote message={error} />}
              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-neon px-4 py-2.5 text-sm font-medium text-void transition hover:bg-[#5affa0] disabled:opacity-50"
              >
                {busy ? "Sending…" : "Send reset code"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={submitReset} className="mt-6 space-y-4">
              <div>
                <label className="label" htmlFor="code">reset code</label>
                <input
                  id="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="field mt-1.5 text-center font-mono text-lg tracking-[0.4em]"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                  required
                />
              </div>
              <div>
                <label className="label" htmlFor="new-password">new password</label>
                <input
                  id="new-password"
                  type="password"
                  className="field mt-1.5"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                  minLength={10}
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
                {busy ? "Updating…" : "Reset and sign in"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          <div className="mt-5 flex items-center justify-between border-t border-white/[0.07] pt-3 font-mono text-[9px] uppercase tracking-[0.14em] text-mist">
            <Link to="/login" className="hover:text-neon">back to sign in</Link>
            <Link to="/register" className="hover:text-neon">create account</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
