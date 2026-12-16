"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useEffect, useMemo, useRef, useState } from "react";
import { Network,
  LayoutGrid, ArrowLeftRight, CalendarRange, Radio, SlidersHorizontal, Inbox, Coins, Gauge, HeartPulse, Sunrise,
  Crown, HelpCircle, FlaskConical, TestTubes, Search, Moon, Sun, Anchor, Menu, X, ShieldCheck, Sparkles, FileText, MessageSquare,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AskPanel } from "./AskPanel";

type NavItem = { href: string; label: string; icon: typeof LayoutGrid; badge?: string };

export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: "Command", items: [
    { href: "/", label: "Overview", icon: LayoutGrid },
    { href: "/trades", label: "Trades & Theses", icon: ArrowLeftRight },
    { href: "/brief", label: "Daily Digest", icon: Sunrise },
    { href: "/ask", label: "Ask Anchorline", icon: MessageSquare },
  ] },
  { title: "Governance", items: [
    { href: "/trust", label: "Trust Layer", icon: ShieldCheck },
    { href: "/sources", label: "Sources & Learning", icon: Radio },
    { href: "/conditions", label: "Rules & Conditions", icon: SlidersHorizontal },
    { href: "/reports", label: "Reports & Feedback", icon: FileText },
    { href: "/owner", label: "Owner Boardroom", icon: Crown },
    { href: "/inbox", label: "Karthik Inbox", icon: Inbox },
  ] },
  { title: "Operations", items: [
    { href: "/health", label: "System Health", icon: HeartPulse },
    { href: "/costs", label: "Costs & ROI", icon: Coins },
    { href: "/weeks", label: "Weekly History", icon: CalendarRange },
    { href: "/calibration", label: "Calibration", icon: Gauge },
    { href: "/selftest", label: "Self-test", icon: FlaskConical },
    { href: "/simulation", label: "Simulation Lab", icon: TestTubes },
    { href: "/components", label: "Component Map", icon: Network },
    { href: "/why", label: "Why This Exists", icon: HelpCircle },
  ] },
];
/** Flat list kept for the command palette and older imports. */
export const NAV_MAIN = NAV_GROUPS.flatMap((g) => g.items);

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(href + "/");
}

const ROLES = [
  { id: "karthik", label: "Karthik — Investment Head (CIO)", short: "Karthik · CIO", initial: "K", sub: "Coimbatore · 14 Families" },
  { id: "anand", label: "Mr Anand — Owner", short: "Mr Anand · Owner", initial: "A", sub: "Principal · Boardroom view" },
  { id: "family", label: "Family Rep — private view", short: "Family Rep", initial: "F", sub: "Token-verified family page" },
] as const;

function RoleSwitcher({ familyHref }: { familyHref: string }) {
  const path = usePathname();
  const router = useRouter();
  const role = path.startsWith("/owner") ? "anand" : "karthik";
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="role-switcher" className="eyebrow">Active Governance Role</label>
      <select id="role-switcher" value={role} className="w-full text-[12.5px] font-medium"
        onChange={(e) => { const v = e.target.value; router.push(v === "anand" ? "/owner" : v === "family" ? familyHref : "/"); }}>
        {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
    </div>
  );
}

/** Slide-over Ask Anchorline, opened from the sidebar launcher (and from anywhere via the `anchorline:ask` event). */
function AskDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden />
      <div className="drawer drawer-left w-[min(440px,100vw)]" role="dialog" aria-modal="true" aria-label="Ask Anchorline">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="text-[13px] font-semibold">Ask Anchorline</span>
          <div className="flex items-center gap-1.5">
            <Link href="/ask" onClick={onClose} className="btn btn-sm">Open full page</Link>
            <button onClick={onClose} className="btn btn-sm btn-icon" aria-label="Close"><X size={15} /></button>
          </div>
        </div>
        <div className="min-h-0 flex-1 p-3"><AskPanel compact className="h-full" /></div>
      </div>
    </>
  );
}

export function Sidebar({ familyHref, counts }: { familyHref: string; counts?: Record<string, number> }) {
  const path = usePathname();
  const [askOpen, setAskOpen] = useState(false);
  useEffect(() => {
    const open = () => setAskOpen(true);
    window.addEventListener("anchorline:ask", open);
    return () => window.removeEventListener("anchorline:ask", open);
  }, []);
  const role = path.startsWith("/owner") ? ROLES[1] : ROLES[0];
  return (
    <>
      <aside className="sticky top-0 hidden h-screen w-[240px] shrink-0 flex-col border-r border-line bg-card lg:flex">
        <div className="flex flex-col gap-4 px-4 pt-4 pb-3">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-on-primary"><Anchor size={16} /></span>
            <span className="text-[15px] font-semibold tracking-[-0.15px]">Anchorline Capital</span>
          </Link>
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-line bg-card2 px-2.5 py-1">
            <span className="dot bg-good" /><span className="mono text-[10.5px] font-semibold tracking-wide text-muted">PAPER ONLY · ALPACA</span>
          </span>
          <RoleSwitcher familyHref={familyHref} />
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-3" aria-label="Main">
          {NAV_GROUPS.map((g) => (
            <div key={g.title} className="flex flex-col gap-0.5">
              <span className="eyebrow px-2.5 pb-1">{g.title}</span>
              {g.items.map(({ href, label, icon: Icon }) => {
                const active = isActive(path, href);
                const n = counts?.[href];
                return (
                  <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn("nav-item", active && "nav-active")}>
                    <Icon size={16} strokeWidth={1.8} />
                    <span className="flex-1">{label}</span>
                    {n ? <span className="mono rounded bg-card2 px-1.5 text-[10.5px] text-muted">{n}</span> : null}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-3 border-t border-line p-3">
          <article className="rounded-lg border border-line bg-primary-container p-3 dark:bg-dark-ask-card">
            <header className="flex items-center gap-1.5 text-on-primary-container"><Sparkles size={14} /><h3 className="text-[12.5px] font-semibold">Real-time answers</h3></header>
            <p className="mt-1 text-[12px] leading-4 text-muted">Ask about any trade, rule, or quiet day</p>
            <button id="ask-anchorline-btn" onClick={() => setAskOpen(true)} className="btn btn-primary btn-sm mt-2.5 w-full">Ask Anchorline</button>
          </article>
          <div className="flex items-center gap-2.5 px-1">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-[12px] font-semibold text-on-primary">{role.initial}</span>
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-semibold">{role.short}</div>
              <div className="truncate text-[11px] text-faint">{role.sub}</div>
            </div>
          </div>
        </div>
      </aside>
      <AskDrawer open={askOpen} onClose={() => setAskOpen(false)} />
    </>
  );
}

export function MobileNav({ familyHref }: { familyHref: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const bottom = [NAV_MAIN[0], NAV_MAIN[1], NAV_GROUPS[1].items[0], NAV_GROUPS[0].items[3]];
  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-line bg-card px-2 py-1.5 lg:hidden" aria-label="Mobile">
        {bottom.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} className={cn("flex flex-col items-center gap-0.5 rounded-md px-3 py-1 text-[10.5px]", isActive(path, href) ? "text-primary dark:text-emerald-bright" : "text-muted")}>
            <Icon size={18} />{label.split(" ")[0]}
          </Link>
        ))}
        <button onClick={() => setOpen(true)} className="flex flex-col items-center gap-0.5 px-3 py-1 text-[10.5px] text-muted" aria-label="More pages"><Menu size={18} />More</button>
      </nav>
      {open && (
        <div className="fixed inset-0 z-50 bg-[var(--scrim)] lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-x-3 bottom-3 max-h-[80vh] overflow-y-auto rounded-lg border border-line bg-card p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex justify-between"><span className="font-semibold">Pages</span><button onClick={() => setOpen(false)} aria-label="Close"><X size={18} /></button></div>
            {NAV_GROUPS.map((g) => (
              <div key={g.title} className="mb-3">
                <div className="eyebrow mb-1">{g.title}</div>
                <div className="grid grid-cols-2 gap-1">
                  {g.items.map(({ href, label, icon: Icon }) => (
                    <Link key={href} href={href} onClick={() => setOpen(false)} className={cn("nav-item", isActive(path, href) && "nav-active")}><Icon size={15} />{label}</Link>
                  ))}
                </div>
              </div>
            ))}
            <Link href={familyHref} onClick={() => setOpen(false)} className="nav-item">Family view</Link>
          </div>
        </div>
      )}
    </>
  );
}

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dark = mounted && resolvedTheme === "dark";
  return (
    <button id="theme-toggle-btn" onClick={() => setTheme(dark ? "light" : "dark")} className="btn btn-icon"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode (Orven Carbon)"}>
      {/* Render both icons and let the .dark class pick one, so there is no hydration flash */}
      <Moon size={16} className="dark:hidden" />
      <Sun size={16} className="hidden dark:block" />
    </button>
  );
}

export function BookSwitcher({ book }: { book: "X" | "P" }) {
  const router = useRouter();
  const set = (b: "X" | "P") => {
    try { document.cookie = `book=${b}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`; } catch { /* ignore */ }
    const u = new URL(window.location.href);
    if (u.searchParams.has("book")) { u.searchParams.set("book", b); router.push(u.pathname + u.search); }
    router.refresh();
  };
  return (
    <div className="seg" role="group" aria-label="Book">
      {(["P", "X"] as const).map((b) => (
        <button key={b} onClick={() => set(b)} aria-pressed={book === b}>{b === "P" ? "PILOT (P)" : "PRACTICE (X)"}</button>
      ))}
    </div>
  );
}

export type PaletteItem = { label: string; href: string; group: string; hint?: string };

export function CommandPalette({ items }: { items: PaletteItem[] }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const pages: PaletteItem[] = useMemo(() => NAV_MAIN.map((n) => ({ label: n.label, href: n.href, group: "Pages" })), []);
  const all = useMemo(() => [...pages, ...items], [pages, items]);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const r = s ? all.filter((i) => `${i.label} ${i.hint ?? ""} ${i.group}`.toLowerCase().includes(s)) : all.slice(0, 14);
    return r.slice(0, 30);
  }, [q, all]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) { e.preventDefault(); setOpen((o) => !o); }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open) { setQ(""); setIdx(0); setTimeout(() => inputRef.current?.focus(), 10); } }, [open]);
  const go = (i: PaletteItem | undefined) => { if (!i) return; setOpen(false); router.push(i.href); };
  return (
    <>
      <button id="quick-search-btn" onClick={() => setOpen(true)} className="btn h-8 w-full max-w-[260px] justify-start bg-card2 text-muted">
        <Search size={14} /><span className="flex-1 text-left">Search</span>
        <kbd className="mono rounded border border-line bg-card px-1.5 text-[10.5px]">⌘K</kbd>
      </button>
      {open && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center bg-[var(--scrim)] p-4 pt-[12vh]" onClick={() => setOpen(false)}>
          <div className="w-full max-w-xl overflow-hidden rounded-lg border border-line bg-card shadow-[var(--shadow-drawer)]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Search">
            <div className="flex items-center gap-2 border-b border-line px-4">
              <Search size={16} className="text-muted" />
              <input ref={inputRef} value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }}
                onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, results.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); } if (e.key === "Enter") go(results[idx]); }}
                placeholder="Jump to a trade ID, ticker, source, week or page" className="h-12 flex-1 border-0 bg-transparent px-0 text-[14px] shadow-none outline-none" style={{ border: 0, boxShadow: "none" }} />
            </div>
            <ul className="max-h-[50vh] overflow-y-auto p-2">
              {results.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">Nothing matches “{q}”.</li>}
              {results.map((r, i) => (
                <li key={r.group + r.href + r.label}>
                  <button onMouseEnter={() => setIdx(i)} onClick={() => go(r)} className={cn("flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[13.5px]", i === idx && "bg-hover")}>
                    <span>{r.label}{r.hint && <span className="ml-2 text-muted">{r.hint}</span>}</span><span className="text-[11px] text-faint">{r.group}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

export function LocalTime({ at, withLabel = true }: { at: string | null; withLabel?: boolean }) {
  if (!at) return <span>—</span>;
  const s = new Date(at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
  return <span suppressHydrationWarning>{s}{withLabel ? " IST" : ""}</span>;
}
