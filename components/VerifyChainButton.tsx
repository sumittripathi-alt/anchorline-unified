"use client";
import { useState } from "react";
import { RefreshCw } from "lucide-react";

/** Re-runs GET /api/audit/verify — recomputes every SHA-256 link from genesis. */
export function VerifyChainButton() {
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setState(null);
    try {
      const j = await (await fetch("/api/audit/verify", { cache: "no-store" })).json();
      setState(j.ok ? (j.verified ? `Recomputed ${j.entries} links · intact` : `Broken at #${j.brokenAtSeq}`) : `Error: ${j.error}`);
    } catch { setState("Could not reach the verifier"); } finally { setBusy(false); }
  };
  return (
    <div className="flex items-center gap-2">
      <span className="mono text-[11px] text-muted" role="status">{state}</span>
      <button onClick={run} disabled={busy} className="btn btn-sm"><RefreshCw size={13} className={busy ? "animate-spin" : ""} />Re-verify</button>
    </div>
  );
}
