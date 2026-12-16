"use client";
import { useState } from "react";
import { FileText, X, Check, Printer, Eye, ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

const AUDIENCES = [
  { id: "karthik_committee", label: "Karthik Committee Brief" },
  { id: "anand_executive", label: "Mr Anand Executive Summary" },
  { id: "family_statement", label: "Client Family Statement" },
] as const;
const DEPTHS = [
  { id: "core", label: "Core Summary", sub: "Equity, Cash, Compliance" },
  { id: "extended", label: "Extended", sub: "Trade Rationales, Verified Links, Source Learning" },
  { id: "full_audit", label: "Full Audit", sub: "Bull/Bear Debates, Daily AI Costs in USD & ₹, SHA-256 Hashes" },
] as const;

type Aud = (typeof AUDIENCES)[number]["id"];
type Depth = (typeof DEPTHS)[number]["id"];

/** 3-step stakeholder report generator → POST /api/reports/generate (JSON + printable HTML). */
export function ReportWizard({ book, familyId }: { book: "P" | "X"; familyId: string }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [aud, setAud] = useState<Aud>("karthik_committee");
  const [depth, setDepth] = useState<Depth>("extended");
  const [html, setHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/reports/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ audience: aud, depth, bookId: book, familyId, format: "json" }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || "failed");
      setHtml(j.html); setStep(3);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const print = () => {
    if (!html) return;
    const w = window.open("", "_blank");
    if (!w) { setErr("Pop-up blocked — allow pop-ups to save the PDF."); return; }
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch { /* user can print manually */ } }, 350);
  };
  const close = () => { setOpen(false); setStep(1); setHtml(null); setErr(null); };

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn btn-primary"><FileText size={15} />Generate Stakeholder Report</button>
      {open && (
        <>
          <div className="scrim" onClick={close} aria-hidden />
          <div className="fixed inset-0 z-[61] flex items-center justify-center p-4" onClick={close}>
            <section id="report-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" className={cn("w-full overflow-hidden rounded-lg border border-line bg-card shadow-[var(--shadow-drawer)]", step === 3 ? "max-w-4xl" : "max-w-2xl")} onClick={(e) => e.stopPropagation()}>
              <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
                <div>
                  <h2 id="modal-title" className="text-[16px] font-semibold">Generate Stakeholder Report (Step {step} of 3)</h2>
                  <p className="text-[12.5px] text-muted">Configure recipient scope, depth, and verifiable audit attachments</p>
                </div>
                <button id="close-modal-btn" onClick={close} className="btn btn-icon btn-sm" aria-label="Close"><X size={15} /></button>
              </header>
              <ol className="flex gap-4 border-b border-line px-5 py-3 text-[12px]">
                {["Audience & Period", "Metrics & Sections", "Preview & Export PDF"].map((l, i) => (
                  <li key={l} className={cn("flex items-center gap-1.5", step === i + 1 ? "font-semibold text-ink" : "text-muted")}>
                    <span className={cn("mono flex h-5 w-5 items-center justify-center rounded-full text-[10.5px]", step > i + 1 ? "bg-good text-white" : step === i + 1 ? "bg-primary text-on-primary" : "bg-card2")}>{step > i + 1 ? <Check size={11} /> : i + 1}</span>{i + 1}. {l}
                  </li>
                ))}
              </ol>
              <div className="px-5 py-4">
                {step === 1 && (
                  <div>
                    <div className="eyebrow mb-2">Target Audience</div>
                    <div className="flex flex-wrap gap-2">{AUDIENCES.map((a) => <button key={a.id} onClick={() => setAud(a.id)} aria-pressed={aud === a.id} className="pill-tab px-3.5 py-1.5 text-[12.5px]">{a.label}{a.id === "family_statement" ? ` (${familyId})` : ""}</button>)}</div>
                    <p className="mt-3 text-[12px] text-muted">Period: {book === "P" ? "Pilot" : "Practice"} book, from its start date to now. Paper trading only.</p>
                  </div>
                )}
                {step === 2 && (
                  <div>
                    <div className="eyebrow mb-2">Report Depth & Included Sections</div>
                    <div className="grid gap-2">{DEPTHS.map((d) => (
                      <label key={d.id} className={cn("flex cursor-pointer items-start gap-3 rounded-md border p-3", depth === d.id ? "border-primary bg-primary-container dark:border-line-strong" : "border-line hover:bg-hover")}>
                        <input type="radio" name="depth" checked={depth === d.id} onChange={() => setDepth(d.id)} className="mt-0.5 p-0" />
                        <span><span className="block text-[13px] font-medium">{d.label}</span><span className="text-[12px] text-muted">{d.sub}</span></span>
                      </label>
                    ))}</div>
                  </div>
                )}
                {step === 3 && html && <iframe title="Report preview" srcDoc={html} sandbox="allow-same-origin" className="h-[55vh] w-full rounded-md border border-line bg-white" />}
                {err && <p className="mt-3 text-[12.5px] text-bad" role="alert">{err}</p>}
              </div>
              <footer className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
                <button onClick={() => (step > 1 ? setStep(step - 1) : close())} className="btn btn-sm"><ArrowLeft size={13} />{step > 1 ? "Back" : "Cancel"}</button>
                <div className="flex gap-2">
                  {step === 1 && <button onClick={() => setStep(2)} className="btn btn-primary btn-sm">Next</button>}
                  {step === 2 && <button onClick={generate} disabled={busy} className="btn btn-primary btn-sm"><Eye size={13} />{busy ? "Generating…" : "Preview"}</button>}
                  {step === 3 && <button id="generate-pdf-btn" onClick={print} className="btn btn-primary btn-sm"><Printer size={13} />Save as PDF / Print</button>}
                </div>
              </footer>
            </section>
          </div>
        </>
      )}
    </>
  );
}
