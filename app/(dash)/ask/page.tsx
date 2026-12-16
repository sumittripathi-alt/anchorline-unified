import { ShieldCheck, Database, Lock, Coins } from "lucide-react";
import { AskPanel } from "@/components/AskPanel";
import { DEFAULT_PROMPTS } from "@/lib/ask-prompts";
import { env } from "@/lib/env";
import { MODEL_ID } from "@/lib/ai/client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ask Anchorline" };

export default async function AskPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const q = sp.q?.slice(0, 500);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="lg:col-span-8">
        <AskPanel quick={["Why did we pass on the last near-miss and what changed after Karthik's email?", ...DEFAULT_PROMPTS]} initialQuestion={q} className="min-h-[640px]" />
      </div>
      <aside className="space-y-4 lg:col-span-4">
        <section className="card p-4">
          <h2 className="h-card">What Ask can see</h2>
          <ul className="mt-3 space-y-2.5 text-[12.5px] leading-[18px]">
            <li className="flex gap-2"><Database size={14} className="mt-0.5 shrink-0 text-faint" /><span>Trades, signals and near-misses, source trust, conditions versions, costs and weekly results — the same records as the dashboard.</span></li>
            <li className="flex gap-2"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-faint" /><span>Read-only tools. It cannot place, change or cancel orders, and cannot edit rules.</span></li>
            <li className="flex gap-2"><Lock size={14} className="mt-0.5 shrink-0 text-faint" /><span>Personal inbox content is never stored, so it can never be quoted.</span></li>
            <li className="flex gap-2"><Coins size={14} className="mt-0.5 shrink-0 text-faint" /><span>Capped at ${env("ASK_DAILY_COST_CEILING_USD", "1")}/day and 10 questions/minute. Model <span className="mono">{MODEL_ID}</span>.</span></li>
          </ul>
        </section>
        <section className="card p-4">
          <h2 className="h-card">How citations work</h2>
          <p className="mt-2 text-[12.5px] leading-[18px] text-muted">Trade IDs such as <span className="mono text-ink">[P-T011]</span> open the full trade record; links open the original filing or article. If the records don&apos;t contain an answer, Ask says so instead of guessing.</p>
        </section>
      </aside>
    </div>
  );
}
