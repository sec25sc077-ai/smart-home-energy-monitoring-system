import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import clsx from "clsx";
import {
  Activity,
  ArrowLeftRight,
  Bot,
  BrainCircuit,
  Globe2,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  Settings as SettingsIcon,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useLiveFeed } from "../hooks/useLiveFeed";
import { initials } from "../lib/format";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/transactions", label: "Transactions", icon: ArrowLeftRight },
  { to: "/accounts", label: "Accounts", icon: Users },
  { to: "/network", label: "Network", icon: Network },
  { to: "/investigations", label: "Investigations", icon: ShieldAlert },
  { to: "/assistant", label: "AI Assistant", icon: Bot },
  { to: "/models", label: "Model Lab", icon: BrainCircuit },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

const TITLES: Record<string, string> = {
  "/": "Global Overview",
  "/transactions": "Transaction Monitoring",
  "/accounts": "Financial Profiles",
  "/network": "Transaction Network",
  "/investigations": "Investigation Centre",
  "/assistant": "AI Assistant",
  "/models": "Model Performance",
  "/settings": "Platform Settings",
};

export default function Layout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [clock, setClock] = useState(new Date());
  const { state: liveState, simulation } = useLiveFeed(true);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const title =
    TITLES[location.pathname] ||
    (location.pathname.startsWith("/accounts/") ? "Financial Profile" : "Global TrustNet");

  useEffect(() => {
    document.title = `${title} · Global TrustNet`;
  }, [title]);

  return (
    <div className="relative flex min-h-screen">
      <div className="pointer-events-none fixed inset-0 grid-bg opacity-60" />

      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/70 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-40 flex w-[248px] flex-col border-r border-white/[0.06] bg-ink/95 backdrop-blur-2xl transition-transform lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center gap-3 px-5 py-5">
          <span className="relative grid h-10 w-10 place-items-center rounded-xl border border-neon/30 bg-neon/10">
            <Globe2 className="h-5 w-5 text-neon" />
            <span className="absolute inset-0 rounded-xl border border-neon/20 animate-pulseRing" />
          </span>
          <div>
            <p className="font-display text-[13px] font-semibold tracking-[0.16em] text-paper">TRUSTNET</p>
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-mist">financial crime intel</p>
          </div>
          <button className="ml-auto text-mist lg:hidden" onClick={() => setMobileOpen(false)}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mx-4 mb-3 rounded-lg border border-white/[0.06] bg-black/30 px-3 py-2">
          <p className="label">environment</p>
          <p className="mt-0.5 text-[11px] text-paper">Simulated data · AML prototype</p>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-4">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                clsx(
                  "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] transition",
                  isActive
                    ? "bg-neon/[0.09] text-neon"
                    : "text-mist hover:bg-white/[0.035] hover:text-paper"
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={clsx(
                      "absolute left-0 top-1/2 h-5 w-[2px] -translate-y-1/2 rounded-full bg-neon transition-opacity",
                      isActive ? "opacity-100" : "opacity-0"
                    )}
                  />
                  <item.icon className="h-[17px] w-[17px]" />
                  <span className="flex-1">{item.label}</span>
                  {item.to === "/investigations" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-danger/80" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/[0.06] px-4 py-4">
          <div className="flex items-center gap-2 text-[11px] text-mist">
            <span
              className={clsx(
                "h-1.5 w-1.5 rounded-full",
                liveState === "open" ? "bg-neon shadow-glow" : "bg-amber"
              )}
            />
            {liveState === "open" ? "Realtime link active" : "Realtime reconnecting"}
          </div>
          <p className="mt-1 font-mono text-[10px] text-mist/70">
            sim {simulation?.running ? (simulation.paused ? "paused" : "running") : "idle"} ·{" "}
            {simulation?.generated ?? 0} generated
          </p>
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-white/[0.06] bg-black/30 px-2.5 py-2">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-moss/50 font-mono text-[10px] text-paper">
              {initials(user?.name || "GT")}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] text-paper">{user?.name}</p>
              <p className="font-mono text-[9px] uppercase tracking-wider text-mist">
                {user?.role?.replace("_", " ")}
              </p>
            </div>
            <button
              onClick={logout}
              title="Sign out"
              className="rounded p-1 text-mist transition hover:bg-white/5 hover:text-danger"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-void/85 px-4 py-3 backdrop-blur-xl sm:px-6">
          <button className="text-mist lg:hidden" onClick={() => setMobileOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate font-display text-base font-medium tracking-wide text-paper sm:text-lg">
              {title}
            </h1>
            <p className="hidden font-mono text-[10px] uppercase tracking-[0.18em] text-mist sm:block">
              global trustnet · financial intelligence operations
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[10px] text-mist sm:flex">
              <Activity className="h-3 w-3 text-neon" />
              {clock.toUTCString().slice(17, 25)} UTC
            </span>
            {simulation?.running && (
              <span className="chip border-neon/30 bg-neon/10 text-neon">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neon" />
                {simulation.paused ? "paused" : "live sim"}
              </span>
            )}
            <span className="hidden rounded-full border border-white/[0.08] px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-mist sm:block">
              {user?.role?.replace("_", " ")}
            </span>
          </div>
        </header>

        <main className="relative flex-1 px-4 pb-10 pt-4 sm:px-6 sm:pt-6">
          <Outlet />
        </main>

        <footer className="border-t border-white/[0.05] px-6 py-3 text-[10px] text-mist/70">
          Global TrustNet · simulated financial data only · risk scores are investigation priorities,
          not findings of guilt · human review required before any action.
        </footer>
      </div>
    </div>
  );
}
