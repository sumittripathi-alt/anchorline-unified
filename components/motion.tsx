"use client";
// Thin wrappers around the React Bits components so every number/title is server-rendered first (final value in the
// DOM before hydration), and motion is skipped entirely with prefers-reduced-motion.
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import CountUp from "./bits/CountUp";
import BlurText from "./bits/BlurText";
import SpotlightCard from "./bits/SpotlightCard";

const Orb = dynamic(() => import("./bits/Orb"), { ssr: false });

function useMotionOk(minWidth = 0) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    try {
      const rm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      setOk(!rm && window.innerWidth >= minWidth);
    } catch { setOk(false); }
  }, [minWidth]);
  return ok;
}

export function AnimatedNumber({ value, text, prefix = "", suffix = "", decimals = 0, className }: { value: number; text: string; prefix?: string; suffix?: string; decimals?: number; className?: string }) {
  const ok = useMotionOk();
  if (!ok || !Number.isFinite(value)) return <span className={className}>{text}</span>;
  const neg = value < 0;
  return (
    <span className={className} aria-label={text}>
      <span aria-hidden>
        {neg ? "−" : ""}{prefix}
        <CountUp to={Math.abs(value)} from={Math.abs(value) * 0.86} duration={0.8} decimals={decimals} separator="," trigger="load" />
        {suffix}
      </span>
    </span>
  );
}

export function Title({ text, className }: { text: string; className?: string }) {
  const ok = useMotionOk();
  if (!ok) return <h1 className={className}>{text}</h1>;
  return <h1 className={className} aria-label={text}><BlurText text={text} delay={60} animateBy="words" direction="top" trigger="load" className="inline" /></h1>;
}

export function Spot({ children, className }: { children: ReactNode; className?: string }) {
  const ok = useMotionOk(768);
  if (!ok) return <div className={className}>{children}</div>;
  return (
    <SpotlightCard className={`${className ?? ""} p-4!`} spotlightColor="rgba(198, 244, 50, 0.28)" theme="dark"
      style={{ ["--spotlight-card-surface" as string]: "rgba(255,255,255,0.045)", ["--spotlight-card-shadow" as string]: "none" }}>
      {children}
    </SpotlightCard>
  );
}

export function OrbVisual() {
  const ok = useMotionOk(768);
  return (
    <div className="relative mx-auto flex h-[170px] w-[170px] items-center justify-center">
      {ok ? <Orb colors={["#c6f432", "#3ccf91", "#0f6b4a"]} backgroundColor="#0b0b0c" /> : <div className="orb" aria-hidden />}
    </div>
  );
}
