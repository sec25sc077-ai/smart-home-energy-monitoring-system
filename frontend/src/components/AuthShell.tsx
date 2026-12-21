import { ArrowLeft, BrainCircuit, Home, Radio, ShieldCheck, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

const POINTS = [
  { icon: Radio, title: "Room-wise IoT monitoring", text: "ESP32 nodes with PZEM energy sensors stream live power and energy." },
  { icon: Home, title: "BLE bands + PIR occupancy", text: "Know who is in which room — and when a room is empty." },
  { icon: BrainCircuit, title: "Isolation Forest + XGBoost", text: "Anomaly detection, energy forecasts and wastage events." },
  { icon: ShieldCheck, title: "Secure by design", text: "Email OTP, Argon2id passwords, rotating sessions, audited host actions." },
];

export default function AuthShell({
  title,
  subtitle,
  children,
  footer,
  variant = "resident",
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  variant?: "resident" | "host";
}) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-void">
      <div className="pointer-events-none absolute inset-0 bg-hero-glow" />
      <div className="pointer-events-none absolute inset-0 bg-grid bg-[length:46px_46px] opacity-40 [mask-image:radial-gradient(circle_at_30%_30%,black,transparent_75%)]" />
      <div className="relative mx-auto flex min-h-screen w-full max-w-6xl flex-col lg:flex-row lg:items-stretch lg:gap-10 lg:px-8">
        {/* Brand panel */}
        <div className="hidden flex-1 flex-col justify-between py-10 lg:flex">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-electric to-cyan shadow-glow">
              <Zap size={20} className="text-white" fill="currentColor" />
            </span>
            <span>
              <span className="block font-display text-lg font-bold tracking-tight text-paper">WattWise</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan">Smart Home Energy</span>
            </span>
          </Link>

          <div className="my-8">
            <p className="chip mb-4 border-cyan/25 bg-cyan/10 text-cyan">{variant === "host" ? "Owner-only access" : "IoT · BLE · Machine Learning"}</p>
            <h2 className="font-display text-4xl font-bold leading-[1.12] tracking-tight text-paper">
              Smart Energy.
              <br />
              <span className="bg-gradient-to-r from-ice via-cyan to-electric bg-clip-text text-transparent">Smarter Living.</span>
            </h2>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-muted">
              {variant === "host"
                ? "The host console is restricted to the project owner. Every household, device, model and audit record is managed from one secure control centre."
                : "Track electricity room by room, identify residents through wearable BLE bands and detect wasted energy before it shows up on your bill."}
            </p>

            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {POINTS.map((point) => (
                <div key={point.title} className="glass p-3.5">
                  <point.icon size={18} className="text-cyan" />
                  <p className="mt-2 text-sm font-semibold text-paper">{point.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{point.text}</p>
                </div>
              ))}
            </div>
          </div>

          <p className="text-xs text-muted/70">Prototype for IoT-based smart home energy monitoring and intelligent wastage detection.</p>
        </div>

        {/* Form panel */}
        <div className="flex w-full flex-1 flex-col justify-center px-4 py-8 sm:px-8 lg:max-w-[520px] lg:py-10">
          <div className="mb-6 flex items-center justify-between lg:hidden">
            <Link to="/" className="inline-flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-electric to-cyan">
                <Zap size={18} className="text-white" fill="currentColor" />
              </span>
              <span className="font-display text-base font-bold text-paper">WattWise</span>
            </Link>
          </div>
          <Link to="/" className="mb-4 hidden items-center gap-1.5 text-xs font-medium text-muted transition hover:text-ice lg:inline-flex">
            <ArrowLeft size={14} /> Back to home
          </Link>

          <div className="glass relative p-5 sm:p-7">
            <div className={`absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent ${variant === "host" ? "via-cyan" : "via-electric"} to-transparent`} />
            <h1 className="font-display text-2xl font-semibold tracking-tight text-paper">{title}</h1>
            {subtitle && <div className="mt-1.5 text-sm leading-relaxed text-muted">{subtitle}</div>}
            <div className="mt-6">{children}</div>
          </div>
          {footer && <div className="mt-5 text-center text-sm text-muted">{footer}</div>}
        </div>
      </div>
    </div>
  );
}
