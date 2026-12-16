"use client";
import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid, ReferenceLine, Legend } from "recharts";

// Every colour is a CSS variable (app/globals.css) so strokes, fills and gridlines flip with the theme — no re-render needed.
export const PALETTE = ["var(--series-1)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-2)", "var(--good)", "var(--warn)", "var(--bad)"];

function useMounted() { const [m, setM] = useState(false); useEffect(() => setM(true), []); return m; }

const tip = {
  contentStyle: { borderRadius: 6, border: "1px solid var(--line)", background: "var(--card)", color: "var(--text)", fontSize: 12, boxShadow: "var(--shadow)" },
  itemStyle: { color: "var(--text)" },
  labelStyle: { color: "var(--muted)" },
};
const axisTick = { fontSize: 11, fill: "var(--faint)", fontFamily: "var(--font-mono)" };

export function Donut({ data, center, centerSub }: { data: { name: string; value: number }[]; center: string; centerSub: string }) {
  const mounted = useMounted();
  return (
    <div className="relative h-[210px] w-full">
      {mounted && (
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="94%" paddingAngle={1.5} cornerRadius={3} stroke="none" isAnimationActive={false}>
              {data.map((d, i) => <Cell key={d.name} fill={d.name === "Cash" ? "var(--card-2)" : PALETTE[i % PALETTE.length]} stroke={d.name === "Cash" ? "var(--line)" : "none"} />)}
            </Pie>
            <Tooltip {...tip} formatter={(v) => `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`} />
          </PieChart>
        </ResponsiveContainer>
      )}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div className="mono text-[18px] font-semibold">{center}</div>
        <div className="text-[11.5px] text-muted">{centerSub}</div>
      </div>
    </div>
  );
}

export function WeekBars({ data }: { data: { label: string; pnl: number; practice: boolean; inProgress: boolean }[] }) {
  const mounted = useMounted();
  if (!mounted) return <div className="h-[200px]" />;
  return (
    <div className="h-[200px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 10, right: 6, left: -12, bottom: 0 }}>
          <defs>
            <pattern id="hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--card-2)" /><line x1="0" y1="0" x2="0" y2="6" stroke="var(--series-5)" strokeWidth="3" />
            </pattern>
          </defs>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} />
          <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={(v) => `$${Math.round(v)}`} />
          <ReferenceLine y={0} stroke="var(--line-strong, var(--line))" />
          <Tooltip {...tip} cursor={{ fill: "var(--hover)" }} formatter={(v) => [`$${Number(v).toFixed(0)}`, "P&L"]} />
          <Bar dataKey="pnl" radius={[3, 3, 0, 0]} maxBarSize={44} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.label} fill={d.practice ? "url(#hatch)" : d.pnl < 0 ? "var(--bad)" : "var(--series-1)"} fillOpacity={d.inProgress ? 0.55 : 1} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export type CurvePoint = { t: string; book: number | null; spy: number | null; anand?: number | null };

/** Cumulative % return: Anchorline (disciplined) vs S&P 500 vs the Anand-mode shadow. */
export function EquityCurve({ data, height = 260, showAnand = true }: { data: CurvePoint[]; height?: number; showAnand?: boolean }) {
  const mounted = useMounted();
  if (!mounted) return <div style={{ height }} />;
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: -6, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="t" tickLine={false} axisLine={false} tick={axisTick} minTickGap={36} />
          <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={(v) => `${v > 0 ? "+" : ""}${Number(v).toFixed(1)}%`} domain={["auto", "auto"]} width={52} />
          <Tooltip {...tip} formatter={(v) => (v === null || v === undefined ? "—" : `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(2)}%`)} />
          <ReferenceLine y={0} stroke="var(--line)" />
          <Line type="monotone" dataKey="book" name="Anchorline Disciplined" stroke="var(--series-1)" strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
          <Line type="monotone" dataKey="spy" name="S&P 500" stroke="var(--series-2)" strokeWidth={1.6} strokeDasharray="4 3" dot={false} connectNulls isAnimationActive={false} />
          {showAnand && <Line type="stepAfter" dataKey="anand" name="Anand Mode Shadow" stroke="var(--series-3)" strokeWidth={1.6} dot={false} connectNulls isAnimationActive={false} />}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Back-compat wrapper used by older pages. */
export function EquityLine({ data, height = 260 }: { data: { t: string; book: number; spy: number | null }[]; height?: number }) {
  return <EquityCurve data={data} height={height} showAnand={false} />;
}

export function Spark({ values, color = "var(--series-1)" }: { values: number[]; color?: string }) {
  if (values.length < 2) return <span className="text-[11px] text-faint">—</span>;
  const w = 80, h = 22, min = Math.min(...values), max = Math.max(...values), r = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - ((v - min) / r) * (h - 2) - 1}`).join(" ");
  return <svg width={w} height={h} aria-hidden><polyline points={pts} fill="none" stroke={color} strokeWidth={1.6} /></svg>;
}

export function CostBars({ data }: { data: { day: string; pipeline: number; ask: number }[] }) {
  const mounted = useMounted();
  if (!mounted) return <div className="h-[220px]" />;
  return (
    <div className="h-[220px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" vertical={false} />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tick={axisTick} />
          <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={(v) => `$${Number(v).toFixed(2)}`} />
          <Tooltip {...tip} cursor={{ fill: "var(--hover)" }} formatter={(v) => `$${Number(v).toFixed(4)}`} />
          <Legend wrapperStyle={{ fontSize: 12, color: "var(--muted)" }} />
          <Bar dataKey="pipeline" name="Pipeline AI" stackId="a" fill="var(--series-1)" isAnimationActive={false} />
          <Bar dataKey="ask" name="Ask Anchorline" stackId="a" fill="var(--series-3)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
