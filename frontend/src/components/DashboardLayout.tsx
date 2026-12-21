import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  BrainCircuit,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileText,
  FlaskConical,
  Home,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  LogOut,
  Menu,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Users,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../lib/api";
import { useLiveUpdates } from "../hooks/useApi";
import { cn } from "./ui";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const RESIDENT_NAV: NavItem[] = [
  { to: "/app", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/app/me", label: "My Energy", icon: UserRound },
  { to: "/app/rooms", label: "Rooms", icon: LayoutGrid },
  { to: "/app/household", label: "Household", icon: Home },
  { to: "/app/analytics", label: "Analytics & Reports", icon: BarChart3 },
  { to: "/app/wastage", label: "Wastage Insights", icon: ShieldAlert },
  { to: "/app/recommendations", label: "Recommendations", icon: Lightbulb },
  { to: "/app/notifications", label: "Notifications", icon: Bell },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

const HOST_NAV: NavItem[] = [
  { to: "/host", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/host/households", label: "Registered Households", icon: Building2 },
  { to: "/host/residents", label: "Registered Residents", icon: Users },
  { to: "/host/energy", label: "Energy Monitoring", icon: Activity },
  { to: "/host/rooms", label: "Rooms & Sensors", icon: LayoutGrid },
  { to: "/host/devices", label: "IoT Device Management", icon: Cpu },
  { to: "/host/ml", label: "ML Analytics", icon: BrainCircuit },
  { to: "/host/wastage", label: "Wastage Records", icon: ShieldAlert },
  { to: "/host/alerts", label: "Alerts & Notifications", icon: BellRing },
  { to: "/host/reports", label: "Reports", icon: FileText },
  { to: "/host/simulation", label: "Simulation Mode", icon: FlaskConical },
  { to: "/host/settings", label: "System Settings", icon: Settings },
  { to: "/host/security", label: "Security & Audit", icon: ShieldCheck },
];

export default function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isHost = user?.role === "host";
  const nav = isHost ? HOST_NAV : RESIDENT_NAV;

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const profileRef = useRef<HTMLDivElement>(null);

  const activeItem = useMemo(() => {
    const sorted = [...nav].sort((a, b) => b.to.length - a.to.length);
    return sorted.find((item) => (item.end ? location.pathname === item.to : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)));
  }, [location.pathname, nav]);

  const loadUnread = useCallback(async () => {
    if (!user) return;
    try {
      if (isHost) {
        const res = await api<{ unread_count: number }>("/host/alerts", { params: { limit: 1, unread_only: true } });
        setUnread(res.unread_count || 0);
      } else {
        const res = await api<{ unread_count: number }>("/resident/notifications", { params: { limit: 1 } });
        setUnread(res.unread_count || 0);
      }
    } catch {
      /* keep the previous count */
    }
  }, [isHost, user]);

  useEffect(() => {
    void loadUnread();
    const timer = setInterval(() => void loadUnread(), 45000);
    return () => clearInterval(timer);
  }, [loadUnread]);

  useEffect(() => {
    setMobileOpen(false);
    setProfileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) setProfileOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const { connected } = useLiveUpdates((event) => {
    if (event.type === "notification" || event.type === "wastage") void loadUnread();
  }, Boolean(user));

  const handleLogout = async () => {
    await logout();
    navigate(isHost ? "/host/login" : "/login", { replace: true });
  };

  const bellTarget = isHost ? "/host/alerts" : "/app/notifications";

  const sidebarContent = (compact: boolean, onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className={cn("flex items-center gap-2.5 px-4 pb-5 pt-5", compact && "justify-center px-2")}>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-electric to-cyan shadow-glow">
          <Zap size={20} className="text-white" fill="currentColor" />
        </div>
        {!compact && (
          <div className="min-w-0">
            <p className="font-display text-base font-bold tracking-tight text-paper">WattWise</p>
            <p className="truncate text-[10px] font-medium uppercase tracking-[0.16em] text-cyan">{isHost ? "Host Console" : "Resident Portal"}</p>
          </div>
        )}
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-4" aria-label="Main navigation">
        {nav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onNavigate}
            title={compact ? item.label : undefined}
            className={({ isActive }) => cn("nav-link", isActive && "nav-link-active", compact && "justify-center px-2")}
          >
            <item.icon size={18} className="shrink-0" />
            {!compact && <span className="truncate">{item.label}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-ice/10 p-2.5">
        <button type="button" onClick={handleLogout} className={cn("nav-link w-full text-crit/90 hover:bg-crit/10 hover:text-crit", compact && "justify-center px-2")} title="Sign out">
          <LogOut size={18} className="shrink-0" />
          {!compact && <span>Logout</span>}
        </button>
        {!compact && (
          <p className="mt-2 px-2 text-[10px] leading-relaxed text-muted/70">
            {isHost ? "Owner-restricted console. Every action is audited." : "Your household data is private to your account."}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-void">
      {/* Desktop sidebar */}
      <aside className={cn("fixed inset-y-0 left-0 z-40 hidden border-r border-ice/10 bg-deep/80 backdrop-blur-xl transition-all duration-200 lg:block", collapsed ? "w-[78px]" : "w-64")}>
        {sidebarContent(collapsed)}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="absolute -right-3 top-20 flex h-6 w-6 items-center justify-center rounded-full border border-ice/20 bg-panel text-muted shadow hover:text-paper"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-void/80 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-ice/10 bg-deep shadow-panel animate-fadeUp">
            <button type="button" onClick={() => setMobileOpen(false)} className="absolute right-3 top-4 rounded-lg p-2 text-muted hover:bg-ice/10 hover:text-paper" aria-label="Close menu">
              <X size={18} />
            </button>
            {sidebarContent(false, () => setMobileOpen(false))}
          </aside>
        </div>
      )}

      <div className={cn("flex min-h-screen flex-col transition-all duration-200", collapsed ? "lg:pl-[78px]" : "lg:pl-64")}>
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-ice/10 bg-void/80 px-4 backdrop-blur-xl sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} className="rounded-lg p-2 text-muted hover:bg-ice/10 hover:text-paper lg:hidden" aria-label="Open navigation menu">
              <Menu size={20} />
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-base font-semibold text-paper sm:text-lg">{activeItem?.label || (isHost ? "Host Console" : "Resident Portal")}</p>
              <p className="hidden truncate text-[11px] text-muted sm:block">{isHost ? "Smart home energy operations centre" : user?.full_name}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-3">
            <span className={cn("hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex", connected ? "border-ok/25 bg-ok/10 text-ok" : "border-ice/15 bg-ice/5 text-muted")} title={connected ? "Real-time updates connected" : "Real-time updates reconnecting"}>
              <span className={cn("h-1.5 w-1.5 rounded-full", connected ? "bg-ok animate-pulse" : "bg-muted")} />
              {connected ? "Live" : "Offline"}
            </span>

            <NavLink to={bellTarget} className="relative rounded-xl p-2 text-muted transition hover:bg-ice/10 hover:text-paper" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}>
              <Bell size={19} />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-crit px-1 text-[10px] font-bold text-white">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </NavLink>

            <div className="relative" ref={profileRef}>
              <button type="button" onClick={() => setProfileOpen((v) => !v)} className="flex items-center gap-2 rounded-xl border border-ice/10 bg-panel/60 px-2 py-1.5 text-left transition hover:border-electric/40" aria-haspopup="menu" aria-expanded={profileOpen}>
                <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white", isHost ? "bg-gradient-to-br from-cyan to-electric" : "bg-gradient-to-br from-electric to-indigo-500")}>
                  {(user?.full_name || "U").slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden min-w-0 sm:block">
                  <span className="block max-w-[130px] truncate text-xs font-semibold text-paper">{user?.full_name}</span>
                  <span className="block text-[10px] uppercase tracking-wider text-muted">{isHost ? "Host Owner" : "Resident"}</span>
                </span>
                <ChevronDown size={14} className="hidden text-muted sm:block" />
              </button>
              {profileOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-ice/15 bg-deep/95 p-2 shadow-panel backdrop-blur-xl animate-fadeUp" role="menu">
                  <div className="border-b border-ice/10 px-2.5 pb-2.5 pt-1.5">
                    <p className="truncate text-sm font-semibold text-paper">{user?.full_name}</p>
                    <p className="truncate text-xs text-muted">{user?.email}</p>
                    <p className="mt-1 inline-flex rounded-full border border-cyan/25 bg-cyan/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan">{isHost ? "Host Owner" : "Resident"}</p>
                  </div>
                  <NavLink to={isHost ? "/host/settings" : "/app/settings"} className="nav-link mt-1" role="menuitem">
                    <Settings size={16} /> Settings
                  </NavLink>
                  {!isHost && (
                    <NavLink to="/app/notifications" className="nav-link" role="menuitem">
                      <Bell size={16} /> Notifications
                    </NavLink>
                  )}
                  <button type="button" onClick={handleLogout} className="nav-link w-full text-crit/90 hover:bg-crit/10 hover:text-crit" role="menuitem">
                    <LogOut size={16} /> Logout
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 px-3 py-4 sm:px-6 sm:py-6">
          <div className="mx-auto w-full max-w-[1500px]">
            <Outlet />
          </div>
        </main>
        <footer className="border-t border-ice/[0.06] px-6 py-4 text-center text-[11px] text-muted/70">
          WattWise Smart Energy · IoT energy monitoring prototype · simulated rows are always labelled DEMO DATA
        </footer>
      </div>
    </div>
  );
}
