import Link from "next/link";
import { cn } from "@/lib/utils";

export function SourcesHealthTabs({ active, note }: { active: "sources" | "health"; note?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex gap-2" role="tablist">
        <Link href="/sources" role="tab" aria-selected={active === "sources"} className={cn("btn", active === "sources" && "btn-primary")}>Sources & Bayesian Learning</Link>
        <Link href="/health" role="tab" aria-selected={active === "health"} className={cn("btn", active === "health" && "btn-primary")}>System Health & Self-Test</Link>
      </div>
      {note && <span className="mono text-[11px] text-faint">{note}</span>}
    </div>
  );
}
