import { useMemo } from "react";
import { COUNTRY_COORDS } from "../lib/format";

interface Route {
  from: string;
  to: string;
  transactions: number;
  volume: number;
}

const R = 128;
const CX = 160;
const CY = 152;

function project(lat: number, lon: number, radius = R) {
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  return {
    x: CX + radius * Math.cos(latRad) * Math.sin(lonRad),
    y: CY - radius * Math.sin(latRad),
    visible: Math.cos(latRad) * Math.cos(lonRad) > -0.15,
  };
}

export default function HoloGlobe({ routes = [] }: { routes?: Route[] }) {
  const latitudes = useMemo(() => [-60, -40, -20, 0, 20, 40, 60], []);
  const meridians = useMemo(() => [0.25, 0.5, 0.75, 1], []);

  const arcs = useMemo(
    () =>
      routes
        .slice(0, 12)
        .map((route, index) => {
          const a = COUNTRY_COORDS[route.from];
          const b = COUNTRY_COORDS[route.to];
          if (!a || !b) return null;
          const start = project(a.lat, a.lon);
          const end = project(b.lat, b.lon);
          if (!start.visible && !end.visible) return null;
          const midX = (start.x + end.x) / 2;
          const midY = (start.y + end.y) / 2;
          const lift = 0.32;
          const controlX = midX + (CX - midX) * lift;
          const controlY = midY + (CY - midY) * lift - 32;
          return {
            id: `${route.from}-${route.to}-${index}`,
            path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${controlX.toFixed(1)} ${controlY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
            start,
            end,
            delay: index * 0.35,
            width: Math.min(2, 0.6 + route.transactions / 40),
          };
        })
        .filter(Boolean) as {
        id: string;
        path: string;
        start: { x: number; y: number };
        end: { x: number; y: number };
        delay: number;
        width: number;
      }[],
    [routes]
  );

  const nodes = useMemo(() => {
    const seen = new Set<string>();
    const list: { country: string; x: number; y: number }[] = [];
    routes.forEach((route) => {
      [route.from, route.to].forEach((country) => {
        const coords = COUNTRY_COORDS[country];
        if (!coords || seen.has(country)) return;
        const point = project(coords.lat, coords.lon);
        if (!point.visible) return;
        seen.add(country);
        list.push({ country, ...point });
      });
    });
    return list.slice(0, 10);
  }, [routes]);

  return (
    <div className="relative flex h-full min-h-[300px] w-full items-center justify-center overflow-hidden">
      <div className="absolute inset-0 grid-bg opacity-40" />
      <div className="absolute h-[260px] w-[260px] rounded-full bg-emerald/[0.07] blur-3xl" />
      <svg viewBox="0 0 320 320" className="relative h-full max-h-[360px] w-full">
        <defs>
          <radialGradient id="globeFill" cx="42%" cy="34%">
            <stop offset="0%" stopColor="#0c2a1c" stopOpacity="0.9" />
            <stop offset="70%" stopColor="#06120d" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#050807" stopOpacity="1" />
          </radialGradient>
          <linearGradient id="arcStroke" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#39FF88" stopOpacity="0.1" />
            <stop offset="50%" stopColor="#39FF88" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#00C878" stopOpacity="0.2" />
          </linearGradient>
          <filter id="glow">
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        <circle cx={CX} cy={CY} r={R + 8} fill="url(#globeFill)" stroke="rgba(57,255,136,0.18)" />
        <circle cx={CX} cy={CY} r={R + 8} fill="none" stroke="rgba(57,255,136,0.06)" strokeWidth="10" />

        {/* Latitude wireframe */}
        {latitudes.map((lat) => {
          const latRad = (lat * Math.PI) / 180;
          const y = CY - R * Math.sin(latRad);
          const rx = R * Math.cos(latRad);
          return (
            <ellipse
              key={lat}
              cx={CX}
              cy={y}
              rx={Math.max(rx, 0.5)}
              ry={Math.max(rx * 0.22, 0.5)}
              fill="none"
              stroke="rgba(57,255,136,0.13)"
              strokeWidth="0.8"
            />
          );
        })}

        {/* Longitude wireframe */}
        {meridians.map((factor) => (
          <ellipse
            key={factor}
            cx={CX}
            cy={CY}
            rx={R * factor}
            ry={R}
            fill="none"
            stroke="rgba(57,255,136,0.11)"
            strokeWidth="0.8"
          />
        ))}
        <circle cx={CX} cy={CY} r={R} fill="none" stroke="rgba(57,255,136,0.28)" strokeWidth="1" />

        {/* Route arcs */}
        {arcs.map((arc) => (
          <g key={arc.id}>
            <path d={arc.path} fill="none" stroke="url(#arcStroke)" strokeWidth={arc.width} />
            <path
              d={arc.path}
              fill="none"
              stroke="#39FF88"
              strokeWidth={arc.width + 0.4}
              strokeDasharray="5 115"
              className="animate-dash"
              style={{ animationDelay: `${arc.delay}s`, filter: "drop-shadow(0 0 3px #39FF88)" }}
            />
          </g>
        ))}

        {/* Country nodes */}
        {nodes.map((node) => (
          <g key={node.country}>
            <circle cx={node.x} cy={node.y} r="6" fill="#39FF88" opacity="0.12" />
            <circle cx={node.x} cy={node.y} r="2.4" fill="#39FF88" filter="url(#glow)" />
          </g>
        ))}

        {/* Scanning ring */}
        <circle
          cx={CX}
          cy={CY}
          r={R + 18}
          fill="none"
          stroke="rgba(57,255,136,0.2)"
          strokeDasharray="2 12"
          className="origin-center animate-[spin_40s_linear_infinite]"
        />
      </svg>

      <div className="absolute bottom-2 left-3 font-mono text-[9px] uppercase tracking-[0.2em] text-mist/70">
        simulated cross-border corridors
      </div>
    </div>
  );
}
