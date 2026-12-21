export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  return Number(value).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtKwh(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  const n = Number(value);
  if (Math.abs(n) >= 1000) return `${fmtNum(n, 0)} kWh`;
  if (Math.abs(n) < 0.01 && n !== 0) return `${(n * 1000).toFixed(0)} Wh`;
  return `${fmtNum(n, digits)} kWh`;
}

export function fmtPower(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  if (n >= 1000) return `${fmtNum(n / 1000, 2)} kW`;
  return `${fmtNum(n, 0)} W`;
}

export function fmtMoney(value: number | null | undefined, currency = "INR"): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(Number(value));
  } catch {
    return `${currency} ${fmtNum(value, 2)}`;
  }
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const raw = /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const raw = /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const raw = /[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`;
  const d = new Date(raw).getTime();
  if (Number.isNaN(d)) return "—";
  const diff = Math.max(Date.now() - d, 0) / 1000;
  if (diff < 45) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.round(diff / 86400)} d ago`;
  return fmtDateTime(iso);
}

export function titleCase(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function maskEmail(email: string | null | undefined): string {
  if (!email || !email.includes("@")) return "your email";
  const [name, domain] = email.split("@");
  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${"*".repeat(Math.max(name.length - visible.length, 1))}@${domain}`;
}

export function pctChange(current: number, previous: number): number | null {
  if (!previous) return null;
  return ((current - previous) / previous) * 100;
}

export function occupancyTone(status: string): "ok" | "warn" | "muted" | "crit" {
  if (status === "occupied") return "ok";
  if (status === "uncertain") return "warn";
  if (status === "unoccupied") return "muted";
  return "muted";
}

export function wastageTone(status: string): "ok" | "warn" | "crit" | "muted" {
  if (status === "normal") return "ok";
  if (status === "unusual") return "warn";
  if (status === "wastage") return "crit";
  return "muted";
}

export function severityTone(severity: string): "ok" | "warn" | "crit" | "info" | "muted" {
  const s = (severity || "").toLowerCase();
  if (s === "critical" || s === "high") return "crit";
  if (s === "medium" || s === "warning") return "warn";
  if (s === "low") return "info";
  return "muted";
}

export function fmtCountdown(seconds: number): string {
  const s = Math.max(Math.floor(seconds), 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function emailStatusLabel(status: string): string {
  switch (status) {
    case "sent":
      return "Email sent";
    case "failed":
      return "Email failed";
    case "not_configured":
      return "Email not configured";
    default:
      return "Email not sent";
  }
}
