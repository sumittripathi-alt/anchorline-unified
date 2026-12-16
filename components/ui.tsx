import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, children, title, action, sub }: { className?: string; children: ReactNode; title?: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  return (
    <section className={cn("card card-pad", className)}>
      {(title || action) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            {title && <h2 className="h-card">{title}</h2>}
            {sub && <p className="mt-0.5 text-[12.5px] leading-[18px] text-muted">{sub}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="display text-[24px] font-semibold leading-[30px] md:text-[28px] md:leading-[34px]">{title}</h1>
        {sub && <p className="mt-1.5 max-w-3xl text-[13.5px] leading-5 text-muted">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export function Chip({ children, className, tone }: { children: ReactNode; className?: string; tone?: "good" | "bad" | "warn" | "lime" | "dark" | "violet" }) {
  const t =
    tone === "good" ? "border-transparent bg-good-tint text-good-ink" :
    tone === "bad" ? "border-transparent bg-bad-tint text-bad-ink" :
    tone === "warn" ? "border-transparent bg-warn-tint text-warn-ink" :
    tone === "lime" ? "border-transparent bg-good-tint text-good-ink" :
    tone === "violet" ? "border-transparent bg-primary-container text-on-primary-container" :
    tone === "dark" ? "border-primary bg-primary text-on-primary" : "";
  return <span className={cn("chip", t, className)}>{children}</span>;
}

export function Stat({ label, value, sub, className, valueClass }: { label: ReactNode; value: ReactNode; sub?: ReactNode; className?: string; valueClass?: string }) {
  return (
    <div className={cn("rounded-lg border border-line bg-card p-4 shadow-[var(--shadow)]", className)}>
      <div className="text-[12px] font-medium text-muted">{label}</div>
      <div className={cn("mono mt-1 text-[22px] font-semibold leading-7", valueClass)}>{value}</div>
      {sub && <div className="mt-0.5 text-[12px] text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line p-8 text-center">
      <div className="font-medium">{title}</div>
      {children && <div className="mx-auto mt-1 max-w-lg text-[13px] text-muted">{children}</div>}
    </div>
  );
}

export function TrustBar({ value }: { value: number | null | undefined }) {
  const v = Math.max(0, Math.min(1, value ?? 0));
  const filled = Math.round(v * 10);
  return (
    <span className="inline-flex items-center gap-1.5" title={`trust ${(v * 100).toFixed(0)}%`}>
      <span className="inline-flex gap-[2px]">
        {Array.from({ length: 10 }).map((_, i) => (
          <span key={i} className={cn("h-3 w-[5px] rounded-[2px]", i < filled ? (v >= 0.65 ? "bg-good" : v >= 0.45 ? "bg-warn" : "bg-bad") : "bg-line dark:bg-dark-tick-inactive")} />
        ))}
      </span>
      <span className="mono text-[11.5px] text-muted">{v.toFixed(2)}</span>
    </span>
  );
}

export function TickerMark({ ticker }: { ticker: string }) {
  return (
    <span className="mono inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-card2 text-[10px] font-semibold text-ink">
      {ticker.slice(0, 4)}
    </span>
  );
}

export function ErrorBox({ what, error }: { what: string; error: unknown }) {
  return (
    <div className="rounded-lg border border-bad/30 bg-bad-tint p-4 text-[13px]">
      <div className="font-medium text-bad">Could not load {what}</div>
      <div className="mt-1 text-muted">{(error as Error)?.message?.slice(0, 300) ?? String(error)}</div>
    </div>
  );
}

export function AiLabel() { return <span className="ai-label">AI</span>; }

export function A({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  const ext = /^https?:/.test(href);
  return ext ? <a href={href} target="_blank" rel="noopener noreferrer" className={cn("link", className)}>{children}</a> : <Link href={href} className={cn("link", className)}>{children}</Link>;
}

export function Delta({ v, d = 2, suffix = "%" }: { v: number | null | undefined; d?: number; suffix?: string }) {
  if (v === null || v === undefined || Number.isNaN(v)) return <span className="text-muted">—</span>;
  return <span className={cn("tnum", v > 0 ? "text-good" : v < 0 ? "text-bad" : "text-muted")}>{v > 0 ? "▲" : v < 0 ? "▼" : "•"} {Math.abs(v).toFixed(d)}{suffix}</span>;
}

/** Segmented micro-progress bar (Stitch): `value` of `max`, coloured by state. */
export function Ticks({ value, max, n = 10, tone }: { value: number; max: number; n?: number; tone?: "good" | "warn" | "bad" }) {
  const filled = Math.max(0, Math.min(n, Math.round((value / Math.max(1e-9, max)) * n)));
  const t = tone ?? "good";
  return (
    <span className="ticks" aria-hidden>
      {Array.from({ length: n }).map((_, i) => <span key={i} className={i < filled ? (t === "good" ? "on" : t) : ""} />)}
    </span>
  );
}

export function Badge({ children, tone = "muted", className }: { children: ReactNode; tone?: "good" | "warn" | "bad" | "info" | "muted"; className?: string }) {
  return <span className={cn("badge", `badge-${tone}`, className)}>{children}</span>;
}

/** KPI card from the Stitch overview strip. */
export function Kpi({ label, value, sub, badge, children, className }: { label: ReactNode; value?: ReactNode; sub?: ReactNode; badge?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <article className={cn("card flex flex-col gap-2 p-4", className)}>
      <header className="flex items-start justify-between gap-2">
        <h2 className="text-[12px] font-medium leading-4 text-muted">{label}</h2>
        {badge}
      </header>
      {value !== undefined && <div className="mono text-[22px] font-semibold leading-7 tracking-[-0.3px]">{value}</div>}
      {children}
      {sub && <p className="mono text-[11px] leading-[14px] text-faint">{sub}</p>}
    </article>
  );
}
