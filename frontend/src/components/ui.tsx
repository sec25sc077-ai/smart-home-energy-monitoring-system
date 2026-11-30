import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { AlertTriangle, ArrowUpRight, Loader2, Minus } from "lucide-react";
import type { RiskCategory } from "../lib/types";
import { riskStyle } from "../lib/format";

export function Panel({
  children,
  className,
  title,
  subtitle,
  action,
  dense,
}: {
  children: ReactNode;
  className?: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  dense?: boolean;
}) {
  return (
    <section className={clsx("glass", className)}>
      {(title || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <div>
            {typeof title === "string" ? (
              <h2 className="font-display text-sm font-medium tracking-wide text-paper">{title}</h2>
            ) : (
              title
            )}
            {subtitle && <p className="mt-0.5 text-xs text-mist">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={dense ? "" : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "neon",
  loading,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: "neon" | "amber" | "danger" | "muted";
  loading?: boolean;
}) {
  const toneClass = {
    neon: "text-neon border-neon/20 bg-neon/[0.07]",
    amber: "text-amber border-amber/20 bg-amber/[0.07]",
    danger: "text-danger border-danger/20 bg-danger/[0.07]",
    muted: "text-mist border-white/10 bg-white/[0.03]",
  }[tone];

  return (
    <div className="glass group relative overflow-hidden p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label">{label}</p>
          {loading ? (
            <div className="mt-2 h-7 w-24 skeleton" />
          ) : (
            <p className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-paper">{value}</p>
          )}
          {hint && <p className="mt-1 text-[11px] text-mist">{hint}</p>}
        </div>
        {icon && (
          <span className={clsx("rounded-lg border p-2 transition group-hover:shadow-glow", toneClass)}>
            {icon}
          </span>
        )}
      </div>
      <span className="pointer-events-none absolute -bottom-6 -right-6 h-16 w-16 rounded-full bg-neon/5 blur-2xl" />
    </div>
  );
}

export function RiskBadge({
  category,
  score,
  size = "sm",
}: {
  category?: RiskCategory | string | null;
  score?: number | null;
  size?: "sm" | "md";
}) {
  const style = riskStyle(category);
  return (
    <span
      className={clsx(
        "chip",
        style.text,
        style.bg,
        style.border,
        size === "md" && "px-3 py-1 text-[11px]"
      )}
    >
      <span className={clsx("h-1.5 w-1.5 rounded-full", style.dot)} />
      {style.label}
      {score !== undefined && score !== null && (
        <span className="font-mono opacity-70">{Math.round(score)}</span>
      )}
    </span>
  );
}

export function ScoreMeter({
  label,
  value,
  color = "#39FF88",
  helper,
}: {
  label: string;
  value: number;
  color?: string;
  helper?: string;
}) {
  const bounded = Math.max(0, Math.min(100, value || 0));
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-xs text-mist">{label}</span>
        <span className="font-mono text-xs text-paper">{bounded.toFixed(0)}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${bounded}%`, backgroundColor: color, boxShadow: `0 0 12px ${color}66` }}
        />
      </div>
      {helper && <p className="mt-1 text-[10px] text-mist/80">{helper}</p>}
    </div>
  );
}

export function RiskGauge({ value, category }: { value: number; category?: RiskCategory }) {
  const bounded = Math.max(0, Math.min(100, value || 0));
  const radius = 52;
  const circumference = Math.PI * radius;
  const offset = circumference - (bounded / 100) * circumference;
  const color = riskStyle(category).hex;
  return (
    <div className="relative mx-auto w-[150px]">
      <svg viewBox="0 0 140 82" className="w-full">
        <path
          d="M 18 74 A 52 52 0 0 1 122 74"
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <path
          d="M 18 74 A 52 52 0 0 1 122 74"
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ filter: `drop-shadow(0 0 6px ${color}80)`, transition: "stroke-dashoffset 900ms ease" }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="font-display text-3xl font-semibold leading-none" style={{ color }}>
          {bounded.toFixed(0)}
        </p>
        <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.2em] text-mist">priority / 100</p>
      </div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs text-mist">
      <Loader2 className="h-4 w-4 animate-spin text-neon" />
      {label || "Loading"}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/10 px-6 py-10 text-center">
      <span className="text-mist">{icon || <Minus className="h-5 w-5" />}</span>
      <p className="text-sm text-paper">{title}</p>
      {description && <p className="max-w-sm text-xs text-mist">{description}</p>}
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger/[0.07] px-3 py-2 text-xs text-rose-200">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "outline" | "danger";
  size?: "sm" | "md";
}) {
  const variants = {
    primary:
      "bg-neon text-void hover:bg-[#5affa0] shadow-[0_0_18px_-6px_rgba(57,255,136,0.7)] disabled:opacity-40",
    ghost: "bg-white/[0.04] text-paper hover:bg-white/[0.08] border border-white/10",
    outline: "border border-neon/30 text-neon hover:bg-neon/10 disabled:opacity-40",
    danger: "border border-danger/30 text-rose-300 hover:bg-danger/10",
  };
  return (
    <button
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:cursor-not-allowed",
        size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-4 py-2 text-sm",
        variants[variant],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function LinkArrow() {
  return <ArrowUpRight className="h-3.5 w-3.5" />;
}

export function SkeletonRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, row) => (
        <div key={row} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }).map((__, col) => (
            <div key={col} className="h-4 skeleton" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { id: T; label: string; count?: number }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg border border-white/[0.07] bg-black/25 p-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => onChange(tab.id)}
          className={clsx(
            "rounded-md px-3 py-1.5 text-xs transition",
            value === tab.id
              ? "bg-neon/15 text-neon shadow-[inset_0_0_0_1px_rgba(57,255,136,0.25)]"
              : "text-mist hover:bg-white/[0.04] hover:text-paper"
          )}
        >
          {tab.label}
          {tab.count !== undefined && <span className="ml-1.5 font-mono text-[10px] opacity-70">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}
