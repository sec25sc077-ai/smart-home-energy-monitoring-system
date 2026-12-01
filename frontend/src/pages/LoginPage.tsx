import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, Fingerprint, Globe2, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import HoloGlobe from "../components/HoloGlobe";
import { ErrorNote } from "../components/ui";
import { useAuth } from "../context/AuthContext";

const DECOR_ROUTES = [
  { from: "United States", to: "United Kingdom", transactions: 42, volume: 3200000 },
  { from: "Singapore", to: "United Arab Emirates", transactions: 18, volume: 1200000 },
  { from: "Switzerland", to: "Hong Kong", transactions: 26, volume: 2400000 },
  { from: "Nigeria", to: "Germany", transactions: 12, volume: 640000 },
  { from: "Brazil", to: "United States", transactions: 22, volume: 980000 },
];

export default function LoginPage() {
  const { login, completeMfa, token, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [portal, setPortal] = useState<"user" | "host">("user");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Sign in · Global TrustNet";
  }, []);

  if (token) return <Navigate to="/" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      if (mfaChallenge) {
        await completeMfa(mfaChallenge, mfaCode.trim());
      } else {
        const result = await login(email, password, portal);
        if (result.mfaRequired && result.challenge) {
          setMfaChallenge(result.challenge);
          return;
        }
      }
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== "/login" ? from : "/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    }
  };

  return (
    <div className="relative grid min-h-screen lg:grid-cols-[1.15fr_.85fr]">
      <div className="pointer-events-none absolute inset-0 grid-bg opacity-70" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-radial-fade" />

      <section className="relative hidden flex-col justify-between border-r border-white/[0.06] px-10 py-10 lg:flex xl:px-16">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl border border-neon/30 bg-neon/10">
            <Globe2 className="h-5 w-5 text-neon" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold tracking-[0.2em] text-paper">GLOBAL TRUSTNET</p>
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-mist">
              financial crime intelligence
            </p>
          </div>
        </div>

        <div className="max-w-xl">
          <motion.p
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="font-mono text-[11px] uppercase tracking-[0.28em] text-neon/80"
          >
            transaction intelligence platform
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08 }}
            className="mt-4 font-display text-4xl font-semibold leading-[1.08] tracking-tight text-paper xl:text-5xl"
          >
            See the network
            <br />
            behind the money.
          </motion.h1>
          <p className="mt-5 max-w-lg text-sm leading-relaxed text-mist">
            Behavioural anomaly detection, graph fund-flow analysis and explainable risk scoring for
            investigators. Runs on a synthetic corpus—no real customer data, no automated enforcement.
          </p>

          <div className="mt-8 grid max-w-lg grid-cols-3 gap-3">
            {[
              { icon: Fingerprint, label: "Behavioural profiling" },
              { icon: ShieldCheck, label: "Network risk engine" },
              { icon: Sparkles, label: "Explainable AI" },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                <item.icon className="h-4 w-4 text-neon" />
                <p className="mt-2 text-[11px] leading-snug text-mist">{item.label}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="relative h-[280px] w-full max-w-xl opacity-90">
          <HoloGlobe routes={DECOR_ROUTES} />
        </div>

        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-mist/60">
        authorized personnel only · all access audited · human review required
        </p>
      </section>

      <section className="relative flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-neon/30 bg-neon/10">
              <Globe2 className="h-5 w-5 text-neon" />
            </span>
            <p className="font-display text-sm font-semibold tracking-[0.2em]">GLOBAL TRUSTNET</p>
          </div>

          <div className="glass p-6 sm:p-7">
            <div className="flex items-center gap-2 text-neon">
              <LockKeyhole className="h-4 w-4" />
              <span className="font-mono text-[10px] uppercase tracking-[0.24em]">secure access</span>
            </div>
            <h2 className="mt-3 font-display text-xl font-medium text-paper">
              {portal === "host" ? "Host sign-in" : "User sign-in"}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-mist">
              {portal === "host"
                ? "Operator console for administrator accounts: risk thresholds, integrations and the audit trail."
                : "Investigator workspace for analyst and senior analyst accounts."}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-white/[0.07] bg-black/30 p-1">
              {(["user", "host"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={portal === option}
                  disabled={Boolean(mfaChallenge)}
                  onClick={() => {
                    setPortal(option);
                    setMfaChallenge(null);
                    setMfaCode("");
                    setError(null);
                  }}
                  className={`rounded-md px-2 py-1.5 font-mono text-[9px] uppercase tracking-[0.16em] transition disabled:opacity-50 ${
                    portal === option ? "bg-neon/15 text-neon" : "text-mist hover:text-paper"
                  }`}
                >
                  {option === "user" ? "user sign-in" : "host sign-in"}
                </button>
              ))}
            </div>

            <form onSubmit={submit} className="mt-5 space-y-4">
              <div>
                <label className="label" htmlFor="email">email</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="username"
                  className="field mt-1.5"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
              {mfaChallenge ? (
                <div>
                  <label className="label" htmlFor="mfa-code">verification code</label>
                  <input
                    id="mfa-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    maxLength={6}
                    placeholder="123456"
                    className="field mt-1.5 text-center font-mono text-lg tracking-[0.4em]"
                    value={mfaCode}
                    onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, ""))}
                    required
                  />
                  <p className="mt-2 text-[10px] leading-relaxed text-mist">
                    Two-factor authentication is enabled. Enter the current 6-digit code from your
                    authenticator app.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMfaChallenge(null);
                      setMfaCode("");
                      setError(null);
                    }}
                    className="mt-1 font-mono text-[9px] uppercase tracking-[0.18em] text-mist hover:text-neon"
                  >
                    use a different account
                  </button>
                </div>
              ) : (
                <div>
                  <label className="label" htmlFor="password">password</label>
                  <input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    className="field mt-1.5"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                </div>
              )}
              {error && <ErrorNote message={error} />}
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-neon px-4 py-2.5 text-sm font-medium text-void shadow-[0_0_24px_-8px_rgba(57,255,136,0.8)] transition hover:bg-[#5affa0] disabled:opacity-50"
              >
                {mfaChallenge
                  ? loading
                    ? "Verifying…"
                    : "Verify and continue"
                  : loading
                    ? "Authenticating…"
                    : portal === "host"
                      ? "Enter host console"
                      : "Enter operations console"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            {!mfaChallenge && (
              <div className="mt-4 flex items-center justify-between border-t border-white/[0.07] pt-3 font-mono text-[9px] uppercase tracking-[0.14em] text-mist">
                <Link to="/register" className="hover:text-neon">
                  create account
                </Link>
                <Link to="/forgot-password" className="hover:text-neon">
                  forgot password
                </Link>
              </div>
            )}

          </div>

          <p className="mt-5 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-mist/60">
            host accounts are issued by the operator
          </p>
        </div>
      </section>
    </div>
  );
}
