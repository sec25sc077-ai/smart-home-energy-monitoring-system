import type { RiskCategory } from "./types";

export const riskStyles: Record<
  RiskCategory,
  { label: string; text: string; bg: string; border: string; dot: string; hex: string }
> = {
  low: {
    label: "Low",
    text: "text-emerald-300",
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/30",
    dot: "bg-emerald-400",
    hex: "#00C878",
  },
  moderate: {
    label: "Moderate",
    text: "text-amber-300",
    bg: "bg-amber-500/10",
    border: "border-amber-500/30",
    dot: "bg-amber-400",
    hex: "#FFB020",
  },
  high: {
    label: "High",
    text: "text-orange-300",
    bg: "bg-orange-500/10",
    border: "border-orange-500/30",
    dot: "bg-orange-400",
    hex: "#FF8A3D",
  },
  critical: {
    label: "Critical",
    text: "text-rose-300",
    bg: "bg-rose-500/10",
    border: "border-rose-500/30",
    dot: "bg-rose-400",
    hex: "#FF4D5A",
  },
};

export function riskStyle(category?: string | null) {
  return riskStyles[(category as RiskCategory) || "low"] ?? riskStyles.low;
}

export function money(value: number, currency = "USD", compact = false): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 2,
  }).format(value);
}

export function compactNumber(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export function dateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value.endsWith("Z") ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function shortDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value.endsWith("Z") ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export function pct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function initials(name: string): string {
  return name
    .split(" ")
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export const SCENARIO_LABELS: Record<string, string> = {
  A: "Normal activity",
  B: "Unusual high value",
  C: "Transaction splitting",
  D: "Rapid fund movement",
  E: "Multi-hop transfers",
  F: "Circular transactions",
  G: "Cross-border activity",
  H: "Legitimate high value",
};

// Rough geo coordinates used by the holographic globe.
export const COUNTRY_COORDS: Record<string, { lat: number; lon: number }> = {
  "United States": { lat: 40.7, lon: -74.0 },
  "United Kingdom": { lat: 51.5, lon: -0.12 },
  Germany: { lat: 50.1, lon: 8.68 },
  Switzerland: { lat: 47.37, lon: 8.54 },
  Singapore: { lat: 1.35, lon: 103.82 },
  "United Arab Emirates": { lat: 25.2, lon: 55.27 },
  "Hong Kong": { lat: 22.32, lon: 114.17 },
  Nigeria: { lat: 6.52, lon: 3.38 },
  Brazil: { lat: -23.55, lon: -46.63 },
  India: { lat: 19.08, lon: 72.88 },
  Australia: { lat: -33.87, lon: 151.21 },
  Canada: { lat: 43.65, lon: -79.38 },
  Netherlands: { lat: 52.37, lon: 4.9 },
  Kenya: { lat: -1.29, lon: 36.82 },
  Japan: { lat: 35.68, lon: 139.69 },
};
