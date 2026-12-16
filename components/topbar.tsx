"use client";
import { usePathname } from "next/navigation";
import { NAV_MAIN } from "./chrome";

const TITLES: Record<string, string> = { "/": "Command Desk", "/trust": "Trust Layer", "/ask": "Ask Anchorline", "/owner": "Owner Boardroom", "/reports": "Reports & Digest", "/sources": "Sources & Learning", "/health": "System Health" };

export function PageTitle() {
  const path = usePathname();
  const key = Object.keys(TITLES).find((k) => (k === "/" ? path === "/" : path === k || path.startsWith(k + "/")));
  const nav = NAV_MAIN.filter((n) => n.href !== "/" && (path === n.href || path.startsWith(n.href + "/"))).sort((a, b) => b.href.length - a.href.length)[0];
  const title = key ? TITLES[key] : nav?.label ?? "Anchorline";
  return <h1 className="truncate text-[16px] font-semibold tracking-[-0.15px]">{title}</h1>;
}
