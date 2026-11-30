import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, Fingerprint, Globe2, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import HoloGlobe from "../components/HoloGlobe";
import { ErrorNote } from "../components/ui";
import { useAuth } from "../context/AuthContext";

const DEMO_ACCOUNTS = [
  { email: "analyst@trustnet.demo", password: "analyst-demo-2026", role: "Analyst", note: "investigate & explain" },
  {
    email: "senior@trustnet.demo",
    password: "senior-demo-2026",
    role: "Senior Analyst",
    note: "close alerts & reset data",
  },
  { email: "admin@trustnet.demo", password: "admin-demo-2026", role: "Administrator", note: "risk weights & models" },
];

const DECOR_ROUTES = [
  { from: "United States", to: "United Kingdom", transactions: 42, volume: 3200000 },
  { from: "Singapore", to: "United Arab Emirates", transactions: 18, volume: 1200000 },
  { from: "Switzerland", to: "Hong Kong", transactions: 26, volume: 2400000 },
  { from: "Nigeria", to: "Germany", transactions: 12, volume: 640000 },
  { from: "Brazil", to: "United States", transactions: 22, volume: 980000 },
];

export default function LoginPage() {
  const { login, token, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("analyst@trustnet.demo");
  const [password, setPassword] = useState("analyst-demo-2026");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = "Sign in · Global TrustNet";
  }, []);

  if (token) return <Navigate to="/" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await login(email, password);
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
            investigators. Built as a simulation—no real customer data, no automated enforcement.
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
        simulated environment · human review required · demo credentials only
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
            <h2 className="mt-3 font-display text-xl font-medium text-paper">Investigator sign-in</h2>
            <p className="mt-1 text-xs text-mist">
              Role-based prototype access. Credentials are seeded locally and are demo-only.
            </p>

            <form onSubmit={submit} className="mt-6 space-y-4">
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
              {error && <ErrorNote message={error} />}
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-neon px-4 py-2.5 text-sm font-medium text-void shadow-[0_0_24px_-8px_rgba(57,255,136,0.8)] transition hover:bg-[#5affa0] disabled:opacity-50"
              >
                {loading ? "Authenticating…" : "Enter operations console"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>

            <div className="mt-6 border-t border-white/[0.07] pt-4">
              <p className="label">demo roles</p>
              <div className="mt-2 space-y-1.5">
                {DEMO_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    onClick={() => {
                      setEmail(account.email);
                      setPassword(account.password);
                      setError(null);
                    }}
                    className="flex w-full items-center justify-between rounded-lg border border-white/[0.06] px-2.5 py-2 text-left transition hover:border-neon/30 hover:bg-neon/[0.04]"
                  >
                    <span>
                      <span className="block text-[11px] text-paper">{account.role}</span>
                      <span className="font-mono text-[9px] text-mist">{account.note}</span>
                    </span>
                    <span className="font-mono text-[9px] text-neon/70">use</span>
                  </button>
                ))}
              </div>
              <p className="mt-3 font-mono text-[9px] leading-relaxed text-mist/70">
                demo passwords are printed above only to make the prototype explorable. Never reuse
                demo credentials in production.
              </p>
            </div>
          </div>

          <p className="mt-5 text-center font-mono text-[9px] uppercase tracking-[0.2em] text-mist/60">
            simulated data · no real banking connections
          </p>
        </div>
      </section>
    </div>
  );
}
