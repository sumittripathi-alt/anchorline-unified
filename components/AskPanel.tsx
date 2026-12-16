"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Sparkles, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_PROMPTS } from "@/lib/ask-prompts";

type Msg = { role: "user" | "ai"; text: string; at: string; citations?: string[] };


const istNow = () => new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });

/** Turns trade IDs (P-T011) and URLs in a grounded answer into links. */
function Linkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s)]+|\b[PX]-T\d{3}\b)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="link text-primary dark:text-emerald-bright">source ↗</a> :
        /^[PX]-T\d{3}$/.test(p) ? <a key={i} href={`/trades/${p}`} className="mono font-medium text-primary underline-offset-2 hover:underline dark:text-emerald-bright">[{p}]</a> : <span key={i}>{p}</span>,
      )}
    </>
  );
}

export function AskPanel({ quick = DEFAULT_PROMPTS, compact = false, initialQuestion, className }: { quick?: string[]; compact?: boolean; initialQuestion?: string; className?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const asked = useRef(false);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    setMsgs((m) => [...m, { role: "user", text, at: istNow() }]);
    setQ(""); setBusy(true);
    try {
      const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: text }) });
      const j = (await r.json()) as { answer?: string; citations?: string[] };
      setMsgs((m) => [...m, { role: "ai", text: j.answer || "No answer.", at: istNow(), citations: j.citations }]);
    } catch {
      setMsgs((m) => [...m, { role: "ai", text: "Ask Anchorline is unreachable right now. Every number is still on the dashboard.", at: istNow() }]);
    } finally {
      setBusy(false);
      setTimeout(() => listRef.current?.scrollTo({ top: 1e6, behavior: "smooth" }), 30);
    }
  };

  useEffect(() => {
    if (initialQuestion && !asked.current) { asked.current = true; void ask(initialQuestion); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion]);

  return (
    <section className={cn("ask-panel flex flex-col", compact ? "h-full" : "min-h-[560px]", className)} aria-label="Ask Anchorline">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary-container text-on-primary-container"><Sparkles size={14} /></span>
          <div>
            <div className="text-[13px] font-semibold leading-4">Anchorline Governance Assistant</div>
            <div className="mono text-[11px] text-faint">Grounded in the records · read-only</div>
          </div>
        </div>
        <span className="badge badge-good"><ShieldCheck size={11} /> Read-only</span>
      </header>

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-[13.5px] leading-[20px]" aria-live="polite">
        {msgs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center">
            <div className="text-[16px] font-semibold">Ask about any trade, rule or quiet day</div>
            <p className="max-w-sm text-[12.5px] text-muted">Answers come only from Anchorline&apos;s own records — trades, signals, sources, conditions, costs — and cite them. It cannot place trades or change rules.</p>
          </div>
        ) : msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "bubble-user" : "bubble-ai"}>
            {m.role === "ai" && <div className="mb-1 flex items-center gap-2"><span className="ai-label">AI</span><span className="mono text-[10.5px] text-faint">Grounded · {m.at} IST</span></div>}
            <div className="whitespace-pre-line">{m.role === "ai" ? <Linkify text={m.text} /> : m.text}</div>
          </div>
        ))}
        {busy && <div className="bubble-ai w-40"><span className="skeleton block h-3 w-full" /><span className="skeleton mt-2 block h-3 w-2/3" /></div>}
      </div>

      <div className="border-t border-line px-4 pt-3 pb-4">
        <div className="mb-3 flex flex-wrap gap-2">
          {quick.slice(0, compact ? 3 : 4).map((x) => (
            <button key={x} type="button" onClick={() => ask(x)} disabled={busy} className="btn btn-sm rounded-full">{x}</button>
          ))}
        </div>
        <form className="flex items-end gap-2 rounded-md border border-line bg-card p-2 focus-within:border-line-strong" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
          <textarea ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} rows={compact ? 1 : 2}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }}
            placeholder="Ask anything about the portfolio" aria-label="Question"
            className="min-h-[36px] flex-1 resize-none border-0 bg-transparent p-1 text-[13.5px] shadow-none focus:shadow-none" style={{ border: 0, boxShadow: "none" }} />
          <button type="submit" disabled={busy || !q.trim()} className="btn btn-primary btn-sm h-8" aria-label="Send">Send <ArrowUp size={14} /></button>
        </form>
      </div>
    </section>
  );
}
