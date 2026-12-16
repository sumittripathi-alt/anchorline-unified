"use client";
import { useState } from "react";
import { Send } from "lucide-react";

type Item = { id: number; author: string; category: string; comment: string; ticker: string | null; tradeId: string | null; at: string };
const CATS = [["note", "Note"], ["good_call", "Good call"], ["flag_source", "Flag source"], ["review_risk", "Review risk"]] as const;

/** AI feedback log: GET list is server-rendered; new notes POST to /api/feedback (hash-chained into the audit ledger). */
export function FeedbackLog({ initial }: { initial: Item[] }) {
  const [items, setItems] = useState(initial);
  const [cat, setCat] = useState<(typeof CATS)[number][0]>("note");
  const [text, setText] = useState("");
  const [ticker, setTicker] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ category: cat, comment: text.trim(), ticker: ticker.trim() || null }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setItems([{ ...j.item, at: j.item.at }, ...items]); setText(""); setTicker(""); setMsg("Recorded and hash-chained.");
    } catch (e) { setMsg(`Not saved: ${(e as Error).message}`); } finally { setBusy(false); }
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} aria-label="Category">{CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <input value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} placeholder="Ticker (optional)" maxLength={8} className="w-32" aria-label="Ticker" />
      </div>
      <div className="mt-2 flex items-start gap-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={1000} placeholder="Feedback for the AI (e.g. ‘blog-only rumours should need an SEC filing first’)" className="flex-1" aria-label="Feedback" />
        <button onClick={send} disabled={busy || text.trim().length < 3} className="btn btn-primary btn-sm"><Send size={13} />Add</button>
      </div>
      <p className="mt-1 h-4 text-[11.5px] text-muted" role="status">{msg}</p>
      <ul className="mt-2 divide-y divide-line">
        {items.length === 0 && <li className="py-6 text-center text-[13px] text-muted">No feedback yet.</li>}
        {items.slice(0, 20).map((f) => (
          <li key={f.id} className="py-2.5 text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2"><span className="badge badge-muted">{f.category.replace("_", " ")}</span>{f.ticker && <span className="mono font-semibold">{f.ticker}</span>}{f.tradeId && <a href={`/trades/${f.tradeId}`} className="mono text-primary hover:underline dark:text-emerald-bright">{f.tradeId}</a>}<span className="mono ml-auto text-[10.5px] text-faint">{f.author} · {new Date(f.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST</span></div>
            <p className="mt-1">{f.comment}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
