import { useEffect, useState } from "react";
import {
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Zap,
} from "lucide-react";
import clsx from "clsx";
import { api, ENDPOINTS } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { SimulationStatus } from "../lib/types";
import { Button, ErrorNote } from "./ui";

const PACKS = [
  { id: "mixed", label: "Mixed" },
  { id: "normal", label: "Normal" },
  { id: "suspicious", label: "Suspicious" },
  { id: "cross_border", label: "Cross-border" },
];

const SCENARIOS = ["A", "B", "C", "D", "E", "F", "G", "H"];

export default function SimControls({
  status,
  onChange,
  compact,
}: {
  status: SimulationStatus | null;
  onChange?: () => void;
  compact?: boolean;
}) {
  const { hasRole } = useAuth();
  const [pack, setPack] = useState(status?.scenario_pack || "mixed");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState(status);

  useEffect(() => setLocalStatus(status), [status]);

  const act = async (label: string, path: string, body?: unknown) => {
    setBusy(label);
    setError(null);
    try {
      const result = await api<SimulationStatus | any>(`${ENDPOINTS.simulation}/${path}`, {
        method: "POST",
        body,
      });
      if (result && "running" in result) setLocalStatus(result as SimulationStatus);
      onChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Simulation action failed");
    } finally {
      setBusy(null);
    }
  };

  const running = localStatus?.running;
  const paused = localStatus?.paused;

  return (
    <div className={clsx("space-y-3", compact && "space-y-2")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5">
          <span
            className={clsx(
              "h-1.5 w-1.5 rounded-full",
              running && !paused ? "animate-pulse bg-neon" : running ? "bg-amber" : "bg-mist"
            )}
          />
          <span className="font-mono text-[10px] uppercase tracking-wider text-mist">
            {running ? (paused ? "paused" : "streaming") : "idle"} · {localStatus?.generated ?? 0} tx
          </span>
        </span>
        <div className="ml-auto flex flex-wrap gap-1.5">
          {!running ? (
            <Button size="sm" onClick={() => act("start", "start", { scenario_pack: pack })} disabled={!!busy}>
              {busy === "start" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Start stream
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => act("pause", paused ? "resume" : "pause")}
                disabled={!!busy}
              >
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {paused ? "Resume" : "Pause"}
              </Button>
              <Button size="sm" variant="danger" onClick={() => act("stop", "stop")} disabled={!!busy}>
                <Square className="h-3.5 w-3.5" /> Stop
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => act("burst", "scenario", { scenario: null })}
            disabled={!!busy}
            title="Inject one random scenario burst"
          >
            <Zap className="h-3.5 w-3.5" /> Inject
          </Button>
          {hasRole("senior_analyst") && (
            <Button size="sm" variant="ghost" onClick={() => act("reset", "reset")} disabled={!!busy} title="Regenerate the dataset">
              <RotateCcw className="h-3.5 w-3.5" /> Reset data
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label mr-1">pack</span>
        {PACKS.map((option) => (
          <button
            key={option.id}
            onClick={() => {
              setPack(option.id);
              if (running) act("pack", "start", { scenario_pack: option.id });
            }}
            className={clsx(
              "rounded-md border px-2 py-1 font-mono text-[10px] uppercase tracking-wider transition",
              pack === option.id
                ? "border-neon/40 bg-neon/10 text-neon"
                : "border-white/10 text-mist hover:border-white/20 hover:text-paper"
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <span className="label mr-1">scenario</span>
        {SCENARIOS.map((code) => (
          <button
            key={code}
            onClick={() => act(`scenario-${code}`, "scenario", { scenario: code })}
            disabled={!!busy}
            className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-mist transition hover:border-neon/40 hover:text-neon disabled:opacity-40"
            title={`Generate scenario ${code}`}
          >
            {code}
          </button>
        ))}
      </div>

      {error && <ErrorNote message={error} />}
    </div>
  );
}
