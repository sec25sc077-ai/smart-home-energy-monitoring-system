import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const axisStyle = { fill: "#94A3B8", fontSize: 11 };

export function ChartTooltip({ active, payload, label, unit = "kWh", formatter }: any) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-xl border border-ice/20 bg-deep/95 px-3 py-2 text-xs shadow-panel backdrop-blur">
      {label !== undefined && <p className="mb-1 font-semibold text-paper">{label}</p>}
      {payload.map((item: any, index: number) => (
        <p key={index} className="flex items-center gap-2 text-muted">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: item.color || item.fill || "#00CFFF" }} />
          <span>{item.name}:</span>
          <span className="font-mono font-medium text-paper">
            {formatter ? formatter(item.value) : `${Number(item.value).toLocaleString(undefined, { maximumFractionDigits: 3 })} ${unit}`}
          </span>
        </p>
      ))}
    </div>
  );
}

export function EnergyAreaChart({
  data,
  xKey = "date",
  yKey = "kwh",
  height = 250,
  color = "#1677FF",
  unit = "kWh",
  formatter,
  name = "Energy",
  xTickFormatter,
}: {
  data: any[];
  xKey?: string;
  yKey?: string;
  height?: number;
  color?: string;
  unit?: string;
  formatter?: (value: number) => string;
  name?: string;
  xTickFormatter?: (value: string) => string;
}) {
  const gradientId = `grad-${yKey}-${color.replace("#", "")}`;
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 6, right: 10, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.45} />
              <stop offset="60%" stopColor="#00CFFF" stopOpacity={0.12} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(115,191,255,0.09)" vertical={false} />
          <XAxis dataKey={xKey} tick={axisStyle} tickLine={false} axisLine={false} minTickGap={24} tickFormatter={xTickFormatter || ((v: string) => (v?.length > 10 ? v.slice(5, 10) : v?.slice(5) || v))} />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={54} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))} />
          <Tooltip content={<ChartTooltip unit={unit} formatter={formatter} />} cursor={{ stroke: "rgba(115,191,255,0.25)", strokeDasharray: "4 4" }} />
          <Area type="monotone" dataKey={yKey} name={name} stroke={color} strokeWidth={2.4} fill={`url(#${gradientId})`} activeDot={{ r: 4, fill: "#00CFFF", stroke: "#0B1426", strokeWidth: 2 }} dot={false} animationDuration={650} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PredictedActualChart({
  data,
  height = 260,
  unit = "kWh",
}: {
  data: { date: string; actual: number | null; predicted: number | null }[];
  height?: number;
  unit?: string;
}) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 6, right: 10, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="grad-actual" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#1677FF" stopOpacity={0.4} />
              <stop offset="100%" stopColor="#1677FF" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id="grad-predicted" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#00CFFF" stopOpacity={0.25} />
              <stop offset="100%" stopColor="#00CFFF" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(115,191,255,0.09)" vertical={false} />
          <XAxis dataKey="date" tick={axisStyle} tickLine={false} axisLine={false} minTickGap={20} tickFormatter={(v: string) => (v?.length > 10 ? v.slice(5) : String(v).slice(5))} />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={54} />
          <Tooltip content={<ChartTooltip unit={unit} />} cursor={{ stroke: "rgba(115,191,255,0.25)", strokeDasharray: "4 4" }} />
          <Area type="monotone" dataKey="actual" name="Actual" stroke="#1677FF" strokeWidth={2.4} fill="url(#grad-actual)" connectNulls={false} dot={false} />
          <Area type="monotone" dataKey="predicted" name="Predicted" stroke="#00CFFF" strokeWidth={2.2} strokeDasharray="6 4" fill="url(#grad-predicted)" connectNulls dot={{ r: 3, fill: "#00CFFF" }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SimpleBarChart({
  data,
  xKey,
  yKey,
  height = 250,
  color = "#1677FF",
  unit = "kWh",
  formatter,
  name = "Energy",
  colors,
}: {
  data: any[];
  xKey: string;
  yKey: string;
  height?: number;
  color?: string;
  unit?: string;
  formatter?: (value: number) => string;
  name?: string;
  colors?: string[];
}) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 6, right: 10, left: -12, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgba(115,191,255,0.09)" vertical={false} />
          <XAxis dataKey={xKey} tick={axisStyle} tickLine={false} axisLine={false} interval={0} tickFormatter={(v: string) => (v?.length > 12 ? `${v.slice(0, 11)}…` : v)} />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={54} />
          <Tooltip content={<ChartTooltip unit={unit} formatter={formatter} />} cursor={{ fill: "rgba(115,191,255,0.06)" }} />
          <Bar dataKey={yKey} name={name} radius={[6, 6, 0, 0]} animationDuration={600}>
            {data.map((_, index) => (
              <Cell key={index} fill={colors ? colors[index % colors.length] : color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
