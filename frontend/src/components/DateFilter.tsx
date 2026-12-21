import { CalendarDays } from "lucide-react";
import { useEffect, useState } from "react";
import { cn, Input } from "./ui";

export interface RangeState {
  range: "today" | "7d" | "30d" | "month" | "custom";
  from?: string;
  to?: string;
}

const OPTIONS: { key: RangeState["range"]; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "month", label: "This month" },
  { key: "custom", label: "Custom" },
];

export function rangeParams(state: RangeState): { range: string; date_from?: string; date_to?: string } {
  return state.range === "custom" ? { range: "custom", date_from: state.from, date_to: state.to } : { range: state.range };
}

function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export default function DateFilter({ value, onChange, className }: { value: RangeState; onChange: (next: RangeState) => void; className?: string }) {
  const [customFrom, setCustomFrom] = useState(value.from || todayIso(-6));
  const [customTo, setCustomTo] = useState(value.to || todayIso());
  const [showCustom, setShowCustom] = useState(value.range === "custom");

  useEffect(() => {
    setShowCustom(value.range === "custom");
  }, [value.range]);

  const applyCustom = () => {
    if (!customFrom || !customTo) return;
    if (customFrom > customTo) return;
    onChange({ range: "custom", from: customFrom, to: customTo });
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 hidden items-center gap-1.5 text-xs font-medium text-muted sm:inline-flex">
          <CalendarDays size={14} /> Period
        </span>
        <div className="flex flex-wrap gap-1 rounded-xl border border-ice/10 bg-deep/60 p-1">
          {OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => {
                if (opt.key === "custom") {
                  setShowCustom(true);
                } else {
                  setShowCustom(false);
                  onChange({ range: opt.key });
                }
              }}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-xs font-semibold transition sm:px-3",
                value.range === opt.key ? "bg-gradient-to-r from-electric to-cyan text-white shadow-glow" : "text-muted hover:bg-ice/10 hover:text-paper"
              )}
              aria-pressed={value.range === opt.key}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      {showCustom && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-ice/10 bg-deep/50 p-2.5">
          <div>
            <label className="label" htmlFor="range-from">From</label>
            <Input id="range-from" type="date" value={customFrom} max={customTo || todayIso()} onChange={(e) => setCustomFrom(e.target.value)} className="w-[150px] py-1.5" />
          </div>
          <div>
            <label className="label" htmlFor="range-to">To</label>
            <Input id="range-to" type="date" value={customTo} min={customFrom} max={todayIso()} onChange={(e) => setCustomTo(e.target.value)} className="w-[150px] py-1.5" />
          </div>
          <button type="button" onClick={applyCustom} className="btn-primary btn-sm" disabled={!customFrom || !customTo || customFrom > customTo}>
            Apply range
          </button>
        </div>
      )}
    </div>
  );
}
