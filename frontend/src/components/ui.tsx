import { clsx, type ClassValue } from "clsx";
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Info, Loader2, RefreshCw, X, XCircle, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { useCountUp } from "../hooks/useApi";
import type { Tone } from "../lib/types";

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

/* ------------------------------- Card ------------------------------- */
export function Card({ children, className, hover = false }: { children: ReactNode; className?: string; hover?: boolean }) {
  return <div className={cn("glass", hover && "glass-hover", className)}>{children}</div>;
}

export function SectionCard({ title, subtitle, actions, children, className }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cn("card-pad", className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h3 className="font-display text-base font-semibold text-paper">{title}</h3>}
            {subtitle && <p className="mt-1 text-xs leading-relaxed text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </Card>
  );
}

/* ------------------------------- Badge ------------------------------- */
const toneClasses: Record<Tone, string> = {
  ok: "border-ok/30 bg-ok/10 text-ok",
  warn: "border-warn/30 bg-warn/10 text-warn",
  crit: "border-crit/30 bg-crit/10 text-crit",
  info: "border-ice/30 bg-ice/10 text-ice",
  muted: "border-ice/15 bg-ice/5 text-muted",
  cyan: "border-cyan/30 bg-cyan/10 text-cyan",
};

export function Badge({ tone = "muted", children, icon: Icon, className, pulse = false }: { tone?: Tone; children: ReactNode; icon?: LucideIcon; className?: string; pulse?: boolean }) {
  return (
    <span className={cn("chip", toneClasses[tone], className)}>
      {Icon ? <Icon size={12} strokeWidth={2.4} className={pulse ? "animate-pulse" : undefined} /> : pulse ? <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" /> : null}
      {children}
    </span>
  );
}

export function DemoBadge() {
  return (
    <span className="chip border-cyan/30 bg-cyan/10 text-cyan" title="This data was produced by Simulation Mode. It is not from real hardware.">
      DEMO DATA
    </span>
  );
}

/* ------------------------------ Buttons ------------------------------ */
interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  loading?: boolean;
  icon?: LucideIcon;
}
export function Button({ variant = "primary", size = "md", loading = false, icon: Icon, className, children, disabled, ...rest }: ButtonProps) {
  const variantClass = { primary: "btn-primary", secondary: "btn-secondary", ghost: "btn-ghost", danger: "btn-danger" }[variant];
  return (
    <button className={cn(variantClass, size === "sm" && "btn-sm", className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 size={15} className="animate-spin" /> : Icon ? <Icon size={size === "sm" ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

/* ------------------------------ Form bits ---------------------------- */
export function Field({ label, htmlFor, error, hint, children }: { label?: ReactNode; htmlFor?: string; error?: string | null; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      {label && (
        <label htmlFor={htmlFor} className="label">
          {label}
        </label>
      )}
      {children}
      {hint && !error && <p className="mt-1.5 text-xs leading-relaxed text-muted/80">{hint}</p>}
      {error && <p className="mt-1.5 text-xs font-medium text-crit">{error}</p>}
    </div>
  );
}

export function Input({ className, error, ...rest }: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  return <input className={cn("field", error && "field-error", className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn("field appearance-none bg-[length:16px] pr-8", className)} {...rest}>
      {children}
    </select>
  );
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn("field min-h-[110px] resize-y", className)} {...rest} />;
}

export function PasswordInput({ className, error, ...rest }: InputHTMLAttributes<HTMLInputElement> & { error?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input type={visible ? "text" : "password"} className={cn("field pr-11", error && "field-error", className)} {...rest} />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-muted transition hover:bg-ice/10 hover:text-paper"
        aria-label={visible ? "Hide password" : "Show password"}
        tabIndex={-1}
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-ice/10 bg-void/40 px-3.5 py-3 transition hover:border-ice/25", disabled && "cursor-not-allowed opacity-60")}>
      <span>
        <span className="block text-sm font-medium text-paper">{label}</span>
        {description && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition", checked ? "border-electric/60 bg-gradient-to-r from-electric to-cyan" : "border-ice/20 bg-deep")}
      >
        <span className={cn("absolute top-0.5 h-4.5 w-4.5 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} style={{ width: 18, height: 18 }} />
      </button>
    </label>
  );
}

/* -------------------------- States & feedback ------------------------ */
export function Spinner({ size = 18, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cn("animate-spin text-cyan", className)} />;
}

export function LoadingState({ label = "Loading data…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Spinner /> {label}
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-16 w-full" />
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-crit/25 bg-crit/[0.06] px-6 py-10 text-center" role="alert">
      <XCircle className="text-crit" size={28} />
      <div>
        <p className="font-medium text-paper">Something went wrong</p>
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, message, action }: { icon?: LucideIcon; title: string; message?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-ice/15 px-6 py-10 text-center">
      {Icon && (
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-electric/10 text-ice">
          <Icon size={20} />
        </div>
      )}
      <div>
        <p className="font-medium text-paper">{title}</p>
        {message && <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">{message}</p>}
      </div>
      {action}
    </div>
  );
}

export function Alert({ tone = "info", title, children, className }: { tone?: Tone; title?: ReactNode; children?: ReactNode; className?: string }) {
  const Icon = { ok: CheckCircle2, warn: AlertTriangle, crit: XCircle, info: Info, muted: Info, cyan: Info }[tone];
  const styles: Record<Tone, string> = {
    ok: "border-ok/30 bg-ok/[0.08] text-ok",
    warn: "border-warn/30 bg-warn/[0.08] text-warn",
    crit: "border-crit/30 bg-crit/[0.08] text-crit",
    info: "border-ice/25 bg-ice/[0.06] text-ice",
    muted: "border-ice/15 bg-ice/[0.04] text-muted",
    cyan: "border-cyan/30 bg-cyan/[0.07] text-cyan",
  };
  return (
    <div className={cn("flex gap-3 rounded-xl border px-3.5 py-3 text-sm", styles[tone], className)} role={tone === "crit" ? "alert" : "status"}>
      <Icon size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 text-paper/90">
        {title && <p className="font-semibold text-paper">{title}</p>}
        {children && <div className={cn("leading-relaxed", title && "mt-0.5")}>{children}</div>}
      </div>
    </div>
  );
}

/* ------------------------------ Stat card ---------------------------- */
export function AnimatedNumber({ value, format, duration = 700, className }: { value: number; format: (n: number) => string; duration?: number; className?: string }) {
  const animated = useCountUp(value, duration);
  return <span className={className}>{format(animated)}</span>;
}

export function StatCard({ label, value, icon: Icon, hint, tone = "info", loading = false, demo = false }: { label: string; value: ReactNode; icon: LucideIcon; hint?: ReactNode; tone?: Tone; loading?: boolean; demo?: boolean }) {
  const iconTone: Record<Tone, string> = {
    ok: "bg-ok/10 text-ok border-ok/20",
    warn: "bg-warn/10 text-warn border-warn/20",
    crit: "bg-crit/10 text-crit border-crit/20",
    info: "bg-electric/15 text-ice border-electric/25",
    muted: "bg-ice/5 text-muted border-ice/15",
    cyan: "bg-cyan/10 text-cyan border-cyan/25",
  };
  return (
    <Card className="card-pad glass-hover overflow-hidden" >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted">{label}</p>
          {loading ? (
            <div className="skeleton mt-2 h-8 w-24" />
          ) : (
            <div className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-paper">{value}</div>
          )}
          {hint && <div className="mt-1 text-xs leading-relaxed text-muted">{hint}</div>}
          {demo && <div className="mt-2"><DemoBadge /></div>}
        </div>
        <div className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border", iconTone[tone])}>
          <Icon size={19} />
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------ Page header -------------------------- */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-paper sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/* -------------------------------- Tabs ------------------------------- */
export function Tabs({ tabs, active, onChange, className }: { tabs: { key: string; label: string; count?: number }[]; active: string; onChange: (key: string) => void; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-1 rounded-xl border border-ice/10 bg-deep/60 p-1", className)}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onChange(tab.key)}
          className={cn(
            "rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm",
            active === tab.key ? "bg-gradient-to-r from-electric/80 to-cyan/70 text-white shadow-glow" : "text-muted hover:bg-ice/10 hover:text-paper"
          )}
        >
          {tab.label}
          {tab.count !== undefined && <span className="ml-1.5 rounded-full bg-void/40 px-1.5 py-0.5 text-[10px] font-mono">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------- Modal ------------------------------- */
export function Modal({ open, onClose, title, children, footer, wide = false }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-void/80 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cn("glass max-h-[92vh] w-full overflow-y-auto rounded-b-none sm:rounded-2xl animate-fadeUp", wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-ice/10 bg-deep/90 px-5 py-4 backdrop-blur">
          <h2 className="font-display text-base font-semibold text-paper">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-ice/10 hover:text-paper" aria-label="Close dialog">
            <X size={18} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-ice/10 bg-deep/90 px-5 py-3 backdrop-blur">{footer}</div>}
      </div>
    </div>
  );
}

/* --------------------------- Progress / meters ----------------------- */
export function Meter({ value, max, tone = "info" }: { value: number; max: number; tone?: Tone }) {
  const pct = max > 0 ? Math.min(Math.max((value / max) * 100, 0), 100) : 0;
  const bar: Record<Tone, string> = {
    ok: "from-ok to-emerald-400",
    warn: "from-warn to-amber-300",
    crit: "from-crit to-rose-400",
    info: "from-electric to-cyan",
    muted: "from-muted to-muted",
    cyan: "from-cyan to-ice",
  };
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-ice/10">
      <div className={cn("h-full rounded-full bg-gradient-to-r transition-all duration-700", bar[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function KeyValue({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-ice/[0.06] py-2 text-sm last:border-0">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium text-paper">{children}</span>
    </div>
  );
}
