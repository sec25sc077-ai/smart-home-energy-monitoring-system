import {
  Activity,
  ArrowRight,
  BarChart3,
  BatteryCharging,
  Bell,
  BookOpen,
  BrainCircuit,
  CheckCircle2,
  ChevronRight,
  CircuitBoard,
  Cpu,
  Database,
  FileText,
  Gauge,
  Home,
  LayoutDashboard,
  Lightbulb,
  LineChart,
  Lock,
  Mail,
  MapPin,
  Menu,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
  Wifi,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Field, Input, Textarea } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../lib/api";

const NAV_LINKS = [
  { href: "#home", label: "Home" },
  { href: "#about", label: "About" },
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How It Works" },
  { href: "#contact", label: "Contact" },
];

const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Gauge, title: "Real-time electricity monitoring", text: "Live power, voltage and current from the main EB meter node and every room node, streamed over WebSockets." },
  { icon: LayoutDashboard, title: "Room-wise consumption tracking", text: "Each room is monitored by an ESP32 node with a PZEM energy sensor and shown as a live status card." },
  { icon: BatteryCharging, title: "Wearable resident identification", text: "BLE bands are detected by room receivers. RSSI gives an approximate room, never a fake precise position." },
  { icon: Activity, title: "Occupancy detection", text: "PIR motion and BLE presence combine in a timeout state machine: occupied, uncertain, then unoccupied." },
  { icon: UserCheck, title: "Individual energy accountability", text: "Energy is attributed to one identified resident, split equally between residents in a room, or left unassigned." },
  { icon: ShieldCheck, title: "Intelligent wastage detection", text: "Rule logic flags unoccupied rooms drawing power above room thresholds, and Isolation Forest catches unusual patterns." },
  { icon: TrendingUp, title: "Energy consumption prediction", text: "XGBoost forecasts daily and monthly kWh and expected bills, with holdout error metrics shown honestly." },
  { icon: Lightbulb, title: "Personalised recommendations", text: "Data-driven saving tips with reasons, priority and clearly labelled estimated savings — never guaranteed results." },
  { icon: BarChart3, title: "Household energy analytics", text: "Daily, weekly and monthly trends, room and resident comparisons, predicted vs actual and cost trends." },
  { icon: Bell, title: "Automated alerts", text: "In-app and email alerts for wastage, unusual use, budget overruns, sensor disconnection and missing readings." },
];

const STEPS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: CircuitBoard, title: "EB Meter + Room Sensors", text: "PZEM-004T modules measure the main meter and each room." },
  { icon: Radio, title: "BLE Bands + PIR Sensors", text: "Wearables identify residents; PIR detects motion." },
  { icon: Cpu, title: "ESP32 + Edge Gateway", text: "Nodes publish MQTT; the gateway buffers offline data." },
  { icon: Database, title: "Data Processing", text: "Validation, de-duplication and storage of every reading." },
  { icon: Activity, title: "Occupancy + Energy Correlation", text: "Room state and watts are aligned in time." },
  { icon: BrainCircuit, title: "Isolation Forest + XGBoost", text: "Anomaly detection and consumption forecasting." },
  { icon: ShieldCheck, title: "Wastage Detection + Prediction", text: "Events and forecasts with reasons and severity." },
  { icon: LayoutDashboard, title: "Individual + Household Dashboard", text: "Live maps, room cards, per-resident energy and analytics." },
  { icon: Bell, title: "Alerts + Energy-Saving Suggestions", text: "Actionable notifications and ranked recommendations." },
];

function HeroVisual() {
  const rooms = [
    { name: "Living Room", icon: Home, status: "Occupied", power: "142 W", tone: "ok", people: "Aarav" },
    { name: "Kitchen", icon: Sparkles, status: "Occupied", power: "310 W", tone: "ok", people: "Meera" },
    { name: "Bedroom 1", icon: Mail, status: "Unoccupied", power: "62 W", tone: "warn", people: "No one" },
    { name: "Study Room", icon: BookOpen, status: "Unoccupied", power: "420 W", tone: "crit", people: "No one" },
  ];
  const toneMap: Record<string, string> = {
    ok: "border-ok/35 text-ok",
    warn: "border-warn/40 text-warn",
    crit: "border-crit/50 text-crit",
  };
  return (
    <div className="relative mx-auto w-full max-w-xl">
      <div className="pointer-events-none absolute -inset-10 rounded-full bg-electric/20 blur-3xl" />
      <div className="glass relative overflow-hidden p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-paper">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan opacity-60" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-cyan" />
            </span>
            Smart Home · Live Overview
          </div>
          <span className="chip border-cyan/30 bg-cyan/10 text-cyan">DEMO DATA</span>
        </div>

        <div className="relative mt-4 rounded-2xl border border-ice/10 bg-void/70 p-4">
          <div className="pointer-events-none absolute inset-0 bg-grid bg-[length:34px_34px] opacity-60" />
          {/* Energy flow lines */}
          <svg viewBox="0 0 400 150" className="relative mb-2 h-24 w-full sm:h-28" aria-hidden="true">
            <path d="M200 10 V40 H70 V120" fill="none" stroke="rgba(115,191,255,0.18)" strokeWidth="2" />
            <path d="M200 40 H330 V120" fill="none" stroke="rgba(115,191,255,0.18)" strokeWidth="2" />
            <path d="M200 40 V120" fill="none" stroke="rgba(115,191,255,0.18)" strokeWidth="2" />
            <path d="M200 10 V40 H70 V120" fill="none" stroke="#00CFFF" strokeWidth="2.4" strokeDasharray="5 9" className="animate-flow" />
            <path d="M200 40 H330 V120" fill="none" stroke="#1677FF" strokeWidth="2.4" strokeDasharray="5 9" className="animate-flow" />
            <path d="M200 40 V120" fill="none" stroke="#73BFFF" strokeWidth="2.4" strokeDasharray="5 9" className="animate-flow" />
            <circle cx="200" cy="10" r="5" fill="#00CFFF" className="animate-pulseGlow" />
            <circle cx="70" cy="120" r="4" fill="#22C55E" />
            <circle cx="200" cy="120" r="4" fill="#F59E0B" />
            <circle cx="330" cy="120" r="4" fill="#EF4444" />
          </svg>

          <div className="relative -mt-16 flex justify-center sm:-mt-20">
            <div className="inline-flex items-center gap-2 rounded-xl border border-electric/40 bg-panel/90 px-3 py-1.5 text-[11px] font-semibold text-paper shadow-glow">
              <Zap size={13} className="text-cyan" fill="currentColor" /> Main EB Meter · 934 W
            </div>
          </div>

          <div className="relative mt-6 grid grid-cols-2 gap-2.5">
            {rooms.map((room) => (
              <div key={room.name} className={`rounded-xl border bg-panel/80 p-2.5 backdrop-blur ${toneMap[room.tone]}`}>
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] font-semibold text-paper">{room.name}</span>
                  <span className={`h-2 w-2 shrink-0 rounded-full ${room.tone === "ok" ? "bg-ok" : room.tone === "warn" ? "bg-warn" : "bg-crit animate-pulse"}`} />
                </div>
                <p className="mt-1 font-display text-base font-semibold text-paper">{room.power}</p>
                <p className="mt-0.5 text-[10px] opacity-90">{room.status} · {room.people}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Floating chips */}
        <div className="mt-4 grid grid-cols-3 gap-2 text-center text-[10px] sm:text-[11px]">
          <div className="rounded-xl border border-ice/10 bg-void/50 px-2 py-2.5">
            <BatteryCharging size={16} className="mx-auto text-cyan" />
            <p className="mt-1 font-medium text-paper">BLE band identified</p>
            <p className="text-muted">RSSI −58 dBm</p>
          </div>
          <div className="rounded-xl border border-crit/25 bg-crit/[0.06] px-2 py-2.5">
            <ShieldCheck size={16} className="mx-auto text-crit" />
            <p className="mt-1 font-medium text-paper">Wastage flagged</p>
            <p className="text-muted">Study · unoccupied</p>
          </div>
          <div className="rounded-xl border border-ice/10 bg-void/50 px-2 py-2.5">
            <BrainCircuit size={16} className="mx-auto text-ice" />
            <p className="mt-1 font-medium text-paper">Next-day forecast</p>
            <p className="text-muted">XGBoost model</p>
          </div>
        </div>
      </div>
      <div className="absolute -left-3 top-16 hidden animate-float rounded-xl border border-ice/20 bg-deep/90 px-3 py-2 text-[11px] text-paper shadow-panel backdrop-blur sm:block" style={{ animationDelay: "0.8s" }}>
        <span className="flex items-center gap-1.5"><Wifi size={12} className="text-ok" /> MQTT · 5 nodes online</span>
      </div>
      <div className="absolute -right-3 bottom-20 hidden animate-float rounded-xl border border-cyan/25 bg-deep/90 px-3 py-2 text-[11px] text-paper shadow-panel backdrop-blur sm:block">
        <span className="flex items-center gap-1.5"><LineChart size={12} className="text-cyan" /> Real-time via WebSocket</span>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { user } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [contact, setContact] = useState({ name: "", email: "", subject: "", message: "" });
  const [contactErrors, setContactErrors] = useState<Record<string, string>>({});
  const [contactBusy, setContactBusy] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactSuccess, setContactSuccess] = useState<string | null>(null);

  const dashboardLink = user ? (user.role === "host" ? "/host" : "/app") : "/login";

  const submitContact = async (event: FormEvent) => {
    event.preventDefault();
    setContactError(null);
    setContactSuccess(null);
    const next: Record<string, string> = {};
    if (contact.name.trim().length < 2) next.name = "Enter your name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())) next.email = "Enter a valid email address.";
    if (contact.message.trim().length < 10) next.message = "Please write at least 10 characters.";
    setContactErrors(next);
    if (Object.keys(next).length) return;
    setContactBusy(true);
    try {
      const res = await api<{ message: string }>("/public/contact", { method: "POST", body: { ...contact, name: contact.name.trim(), email: contact.email.trim().toLowerCase(), subject: contact.subject.trim() || "Project enquiry", message: contact.message.trim() } });
      setContactSuccess(res.message);
      setContact({ name: "", email: "", subject: "", message: "" });
    } catch (err) {
      setContactError((err as ApiError).detail || "Could not send your message. Please try again.");
    } finally {
      setContactBusy(false);
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-void text-paper">
      {/* Navigation */}
      <header className="fixed inset-x-0 top-0 z-50 border-b border-ice/[0.08] bg-void/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a href="#home" className="flex shrink-0 items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-electric to-cyan shadow-glow">
              <Zap size={18} className="text-white" fill="currentColor" />
            </span>
            <span className="leading-tight">
              <span className="block font-display text-base font-bold tracking-tight">WattWise</span>
              <span className="block text-[9px] font-semibold uppercase tracking-[0.2em] text-cyan">Smart Energy</span>
            </span>
          </a>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Landing navigation">
            {NAV_LINKS.map((link) => (
              <a key={link.href} href={link.href} className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition hover:bg-ice/10 hover:text-paper">
                {link.label}
              </a>
            ))}
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <Link to={dashboardLink} className="btn-ghost btn-sm">
              <LayoutDashboard size={14} /> {user ? "Dashboard" : "Explore Dashboard"}
            </Link>
            <Link to="/login" className="btn-secondary btn-sm">Login</Link>
            <Link to="/register" className="btn-primary btn-sm">Register</Link>
          </div>
          <button type="button" onClick={() => setMenuOpen((v) => !v)} className="rounded-lg p-2 text-muted hover:bg-ice/10 hover:text-paper lg:hidden" aria-label="Toggle menu" aria-expanded={menuOpen}>
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
        {menuOpen && (
          <div className="border-t border-ice/10 bg-void/95 px-4 py-4 backdrop-blur-xl lg:hidden">
            <div className="flex flex-col gap-1">
              {NAV_LINKS.map((link) => (
                <a key={link.href} href={link.href} onClick={() => setMenuOpen(false)} className="rounded-lg px-3 py-2.5 text-sm font-medium text-muted hover:bg-ice/10 hover:text-paper">
                  {link.label}
                </a>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Link to="/login" onClick={() => setMenuOpen(false)} className="btn-secondary">Login</Link>
              <Link to="/register" onClick={() => setMenuOpen(false)} className="btn-primary">Register</Link>
              <Link to={dashboardLink} onClick={() => setMenuOpen(false)} className="btn-ghost col-span-2"><LayoutDashboard size={15} /> {user ? "Open Dashboard" : "Explore Dashboard"}</Link>
              <Link to="/host/login" onClick={() => setMenuOpen(false)} className="btn-ghost col-span-2"><ShieldCheck size={15} /> Host Console</Link>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* Hero */}
        <section id="home" className="relative overflow-hidden scroll-mt-20 pb-16 pt-28 sm:pb-24 sm:pt-36">
          <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
          <div className="pointer-events-none absolute inset-0 bg-grid bg-[length:46px_46px] opacity-50 [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_72%)]" />
          <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:gap-10 lg:px-8">
            <div className="animate-fadeUp">
              <div className="mb-5 inline-flex flex-wrap items-center gap-2 rounded-full border border-ice/15 bg-panel/60 px-3 py-1.5 text-[11px] font-medium text-muted backdrop-blur">
                <span className="h-1.5 w-1.5 rounded-full bg-ok" /> IoT · BLE Wearables · PIR · Isolation Forest · XGBoost
              </div>
              <h1 className="font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl xl:text-6xl">
                SMART ENERGY.
                <br />
                <span className="bg-gradient-to-r from-ice via-cyan to-electric bg-clip-text text-transparent">SMARTER LIVING.</span>
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">
                An intelligent IoT-powered energy monitoring ecosystem that connects people, rooms and electricity consumption to detect wastage and create smarter homes.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link to="/register" className="btn-primary px-5 py-3 text-base">
                  Get Started <ArrowRight size={17} />
                </Link>
                <Link to={dashboardLink} className="btn-secondary px-5 py-3 text-base">
                  <LayoutDashboard size={17} /> Explore Dashboard
                </Link>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5"><Lock size={13} className="text-ice" /> Email OTP + Argon2id security</span>
                <span className="inline-flex items-center gap-1.5"><ShieldCheck size={13} className="text-ice" /> Owner-only host console</span>
                <Link to="/host/login" className="font-medium text-ice/90 underline-offset-4 hover:underline">Host login →</Link>
              </div>
              <div className="mt-8 grid max-w-lg grid-cols-2 gap-2 sm:grid-cols-4">
                {["Room-wise sensing", "BLE + PIR occupancy", "ML wastage detection", "CSV & PDF reports"].map((item) => (
                  <div key={item} className="flex items-center gap-1.5 rounded-lg border border-ice/10 bg-panel/40 px-2.5 py-2 text-[11px] font-medium text-paper/90">
                    <CheckCircle2 size={13} className="shrink-0 text-ok" /> {item}
                  </div>
                ))}
              </div>
            </div>
            <div className="animate-fadeUp" style={{ animationDelay: "0.12s" }}>
              <HeroVisual />
            </div>
          </div>
        </section>

        {/* About */}
        <section id="about" className="scroll-mt-24 border-t border-ice/[0.06] py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center">
              <div>
                <p className="chip border-cyan/25 bg-cyan/10 text-cyan"><Sparkles size={12} /> About the project</p>
                <h2 className="section-title mt-4 text-2xl sm:text-3xl">One platform connecting people, rooms and electricity.</h2>
                <p className="mt-4 text-sm leading-relaxed text-muted sm:text-base">
                  WattWise combines <span className="text-paper">main-meter and room-level electricity monitoring</span> with <span className="text-paper">wearable BLE identification</span>, <span className="text-paper">PIR occupancy detection</span> and machine learning to find electricity that is being used when nobody needs it.
                </p>
                <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
                  When a room is empty but still drawing power above its allowed threshold, the system raises a wastage event with a clear reason and a recommended action. Isolation Forest highlights unusual consumption patterns, while XGBoost forecasts daily and monthly energy use and expected bills.
                </p>
                <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
                  Every reading is stored with its source. Simulated rows are marked <span className="font-semibold text-cyan">DEMO DATA</span>, so a prototype demonstration can never be confused with real hardware measurements.
                </p>
                <div className="mt-6 flex flex-wrap gap-2 text-xs">
                  {["ESP32 + PZEM-004T", "MQTT", "WebSockets", "PostgreSQL", "FastAPI", "React + TypeScript"].map((t) => (
                    <span key={t} className="rounded-lg border border-ice/15 bg-panel/50 px-2.5 py-1.5 font-medium text-paper/85">{t}</span>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { icon: Gauge, title: "Measure", text: "Main EB meter and each room's ESP32 node report voltage, current, power and energy in kWh." },
                  { icon: Users, title: "Identify", text: "BLE bands worn by residents are matched to room receivers. Unidentified people stay unidentified." },
                  { icon: BrainCircuit, title: "Learn", text: "Isolation Forest detects anomalies. XGBoost predicts next-day and next-month consumption." },
                  { icon: Lightbulb, title: "Act", text: "Alerts, wastage events and ranked recommendations tell residents exactly what to switch off and why." },
                ].map((item) => (
                  <div key={item.title} className="glass card-pad glass-hover">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-electric/25 to-cyan/10 text-ice">
                      <item.icon size={19} />
                    </div>
                    <h3 className="mt-3 font-display text-base font-semibold">{item.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">{item.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-24 border-t border-ice/[0.06] py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="chip border-cyan/25 bg-cyan/10 text-cyan"><StarIcon /> Features</p>
              <h2 className="section-title mt-4 text-2xl sm:text-3xl">Everything a smart home needs to stop wasting energy.</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">Ten connected capabilities, built from real IoT ingestion through to machine learning and personalised advice.</p>
            </div>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {FEATURES.map((feature, index) => (
                <div key={feature.title} className="glass card-pad glass-hover group">
                  <div className="flex items-center justify-between">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-electric/25 to-cyan/10 text-ice transition group-hover:from-electric/40">
                      <feature.icon size={19} />
                    </div>
                    <span className="font-mono text-[11px] text-muted/60">{String(index + 1).padStart(2, "0")}</span>
                  </div>
                  <h3 className="mt-3 text-sm font-semibold text-paper">{feature.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted">{feature.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-24 border-t border-ice/[0.06] py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="chip border-cyan/25 bg-cyan/10 text-cyan"><CircuitBoard size={12} /> How it works</p>
              <h2 className="section-title mt-4 text-2xl sm:text-3xl">From the meter to your dashboard, end to end.</h2>
              <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">The complete system architecture — every stage below exists in this prototype (simulation replaces hardware until ESP32 devices are connected).</p>
            </div>
            <div className="mt-10 flex flex-col items-stretch gap-2 xl:flex-row xl:items-center">
              {STEPS.map((step, index) => (
                <div key={step.title} className="flex items-center gap-2 xl:min-w-0 xl:flex-1 xl:flex-col xl:gap-0">
                  <div className="glass w-full flex-1 p-3.5 xl:min-h-[168px] xl:p-3">
                    <div className="flex items-center justify-between">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-electric/30 to-cyan/15 text-cyan">
                        <step.icon size={16} />
                      </span>
                      <span className="font-mono text-[10px] font-semibold text-cyan/80">STEP {index + 1}</span>
                    </div>
                    <h3 className="mt-2.5 text-[13px] font-semibold leading-snug text-paper">{step.title}</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">{step.text}</p>
                  </div>
                  {index < STEPS.length - 1 && (
                    <ChevronRight size={16} className="mx-auto my-0.5 shrink-0 rotate-90 text-cyan/60 xl:my-0 xl:mx-0.5 xl:mt-3 xl:rotate-0" />
                  )}
                </div>
              ))}
            </div>
            <div className="mt-8 grid gap-3 sm:grid-cols-3">
              {[
                { icon: Database, title: "Time-series first", text: "Readings are append-only and indexed by household, room, device and timestamp. SQLite works locally; PostgreSQL with BRIN/Timescale-style indexing is used in production." },
                { icon: Wifi, title: "Offline tolerant", text: "The edge gateway queues readings in SQLite while the internet is down and synchronises them when connectivity returns. Last sync time is shown in dashboards." },
                { icon: ShieldCheck, title: "Honest by default", text: "Measurement differences between the main meter and room sum are shown, not hidden. Labelled DEMO DATA never mixes silently with real readings." },
              ].map((item) => (
                <div key={item.title} className="glass card-pad">
                  <item.icon size={18} className="text-cyan" />
                  <h3 className="mt-2 text-sm font-semibold">{item.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{item.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Simulation / CTA */}
        <section className="border-t border-ice/[0.06] py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="glass relative overflow-hidden p-6 sm:p-10">
              <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-electric/25 blur-3xl" />
              <div className="pointer-events-none absolute -bottom-28 -left-16 h-72 w-72 rounded-full bg-cyan/10 blur-3xl" />
              <div className="relative grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-center">
                <div>
                  <p className="chip border-cyan/25 bg-cyan/10 text-cyan"><Sparkles size={12} /> Simulation Mode</p>
                  <h2 className="section-title mt-4 text-2xl sm:text-3xl">No hardware yet? Demonstrate the full system today.</h2>
                  <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">
                    Register a household and the prototype provisions five rooms with simulated ESP32 nodes, PZEM, PIR and BLE sensors, 30 days of labelled history, an XGBoost forecast and personalised recommendations. The host console can start, pause or reset simulation and inject occupancy changes, resident movements, power spikes, sensor disconnections and sample wastage events.
                  </p>
                  <ul className="mt-4 grid gap-2 text-sm text-paper/90 sm:grid-cols-2">
                    {["Real MQTT + REST ingestion paths", "Same dashboards for hardware and simulation", "Every simulated row labelled DEMO DATA", "Owner-only host console with audit log"].map((item) => (
                      <li key={item} className="flex items-start gap-2"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-ok" /> {item}</li>
                    ))}
                  </ul>
                </div>
                <div className="flex flex-col gap-3">
                  <Link to="/register" className="btn-primary w-full py-3 text-base">Create a household account <ArrowRight size={17} /></Link>
                  <Link to="/login" className="btn-secondary w-full py-3">Resident sign in</Link>
                  <Link to="/host/login" className="btn-secondary w-full py-3"><ShieldCheck size={16} /> Host owner sign in</Link>
                  <p className="text-center text-[11px] leading-relaxed text-muted">Host access is provisioned only from server environment variables — there is no public host registration.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Contact */}
        <section id="contact" className="scroll-mt-24 border-t border-ice/[0.06] py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-10 lg:grid-cols-[1fr_1.05fr]">
              <div>
                <p className="chip border-cyan/25 bg-cyan/10 text-cyan"><Mail size={12} /> Contact</p>
                <h2 className="section-title mt-4 text-2xl sm:text-3xl">Questions about the prototype or hardware setup?</h2>
                <p className="mt-3 max-w-lg text-sm leading-relaxed text-muted sm:text-base">
                  Send a message to the project team. Messages are stored in the backend and appear in the host console's inbox — nothing is lost to a fake form.
                </p>
                <div className="mt-6 space-y-3 text-sm">
                  <div className="flex items-start gap-3 rounded-xl border border-ice/10 bg-panel/40 p-3.5">
                    <Cpu size={18} className="mt-0.5 shrink-0 text-cyan" />
                    <div><p className="font-medium text-paper">Hardware integration</p><p className="mt-0.5 text-xs leading-relaxed text-muted">ESP32 nodes publish to <span className="font-mono text-[11px] text-ice">home/&lt;household_id&gt;/room/&lt;room_id&gt;/energy</span> and related MQTT topics.</p></div>
                  </div>
                  <div className="flex items-start gap-3 rounded-xl border border-ice/10 bg-panel/40 p-3.5">
                    <FileText size={18} className="mt-0.5 shrink-0 text-cyan" />
                    <div><p className="font-medium text-paper">Documentation</p><p className="mt-0.5 text-xs leading-relaxed text-muted">Setup, deployment, MQTT, ESP32 wiring and email OTP guides are in the repository <span className="font-mono text-[11px] text-ice">docs/</span> folder.</p></div>
                  </div>
                  <div className="flex items-start gap-3 rounded-xl border border-ice/10 bg-panel/40 p-3.5">
                    <MapPin size={18} className="mt-0.5 shrink-0 text-cyan" />
                    <div><p className="font-medium text-paper">Project</p><p className="mt-0.5 text-xs leading-relaxed text-muted">Smart Home Energy Monitoring and Intelligent Wastage Detection System — academic / prototype deployment.</p></div>
                  </div>
                </div>
              </div>

              <form onSubmit={submitContact} noValidate className="glass card-pad space-y-4" aria-label="Contact form">
                {contactSuccess && <Alert tone="ok" title="Message received">{contactSuccess}</Alert>}
                {contactError && <Alert tone="crit" title="Message not sent">{contactError}</Alert>}
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Your name" htmlFor="contact-name" error={contactErrors.name}>
                    <Input id="contact-name" placeholder="Full name" value={contact.name} error={Boolean(contactErrors.name)} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
                  </Field>
                  <Field label="Email address" htmlFor="contact-email" error={contactErrors.email}>
                    <Input id="contact-email" type="email" placeholder="you@example.com" value={contact.email} error={Boolean(contactErrors.email)} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
                  </Field>
                </div>
                <Field label="Subject" htmlFor="contact-subject">
                  <Input id="contact-subject" placeholder="e.g. ESP32 wiring question" value={contact.subject} onChange={(e) => setContact({ ...contact, subject: e.target.value })} />
                </Field>
                <Field label="Message" htmlFor="contact-message" error={contactErrors.message}>
                  <Textarea id="contact-message" placeholder="How can the project team help?" value={contact.message} onChange={(e) => setContact({ ...contact, message: e.target.value })} />
                </Field>
                <Button type="submit" loading={contactBusy} icon={Send} className="w-full sm:w-auto">
                  {contactBusy ? "Sending message…" : "Send message"}
                </Button>
              </form>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-ice/10 bg-deep/40 py-10">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr] lg:px-8">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-electric to-cyan">
                <Zap size={18} className="text-white" fill="currentColor" />
              </span>
              <span>
                <span className="block font-display text-base font-bold">WattWise</span>
                <span className="block text-[9px] font-semibold uppercase tracking-[0.2em] text-cyan">Smart Home Energy</span>
              </span>
            </div>
            <p className="mt-3 max-w-sm text-xs leading-relaxed text-muted">
              Smart Home Energy Monitoring and Intelligent Wastage Detection System. A full-stack IoT prototype with BLE wearable identification, PIR occupancy, Isolation Forest anomaly detection and XGBoost forecasting.
            </p>
            <p className="mt-3 text-[11px] text-muted/70">Simulated readings are always labelled DEMO DATA. Savings and forecasts are estimates, not guarantees.</p>
          </div>
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted">Explore</p>
            <ul className="space-y-2 text-sm text-muted">
              {NAV_LINKS.map((link) => (
                <li key={link.href}><a href={link.href} className="transition hover:text-ice">{link.label}</a></li>
              ))}
              <li><Link to="/login" className="transition hover:text-ice">Resident login</Link></li>
              <li><Link to="/register" className="transition hover:text-ice">Create account</Link></li>
            </ul>
          </div>
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted">Portals</p>
            <ul className="space-y-2 text-sm text-muted">
              <li><Link to="/app" className="transition hover:text-ice">Resident dashboard</Link></li>
              <li><Link to="/host/login" className="transition hover:text-ice">Host console (owner only)</Link></li>
              <li><Link to="/forgot-password" className="transition hover:text-ice">Reset password</Link></li>
            </ul>
          </div>
        </div>
        <div className="mx-auto mt-8 flex max-w-7xl flex-col items-center justify-between gap-2 border-t border-ice/[0.06] px-4 pt-6 text-[11px] text-muted/70 sm:flex-row sm:px-6 lg:px-8">
          <span>© {new Date().getFullYear()} WattWise Smart Energy · Prototype project.</span>
          <span className="inline-flex items-center gap-1.5"><Lock size={12} /> Secure authentication · Email OTP · Role-based access</span>
        </div>
      </footer>
    </div>
  );
}

function StarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2l2.9 6.26L22 9.27l-5 4.87L18.18 22 12 18.56 5.82 22 7 14.14l-5-4.87 7.1-1.01L12 2z" />
    </svg>
  );
}
