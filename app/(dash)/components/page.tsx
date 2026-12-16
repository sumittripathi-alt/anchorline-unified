import { buildComponentMap } from "@/lib/component-map";
import { Card, Badge, ErrorBox, A } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Component Map · Anchorline" };

const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="grid grid-cols-[180px_1fr] gap-3 border-t border-line py-2 text-[13px] first:border-t-0"><div className="text-muted">{k}</div><div>{v}</div></div>
);

export default async function ComponentMapPage() {
  let m;
  try { m = await buildComponentMap(); } catch (e) { return <ErrorBox what="the component map" error={e} />; }
  const live = m.sources.filter((s) => !s.dropped);
  return (
    <div className="space-y-5">
      <div className="card p-5">
        <h1 className="text-[20px] font-semibold">Component Map</h1>
        <p className="mt-1 text-[13px] text-muted">{m.system.mandate}</p>
        <p className="mt-2 text-[12.5px] text-muted">
          Everything in one place, read live from the code&apos;s own registries and the database (generated {new Date(m.generatedAt).toUTCString()}).
          Machine-readable copy: <A href="/api/component-map">/api/component-map</A>.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge tone="good">{m.integrations.filter((i) => i.live).length}/{m.integrations.length} integrations live</Badge>
          <Badge tone="good">{live.length} data sources ({live.filter((s) => s.role === "trade").length} can trigger a trade)</Badge>
          <Badge tone="info">{m.gates.length} risk gates</Badge>
          <Badge tone="info">{m.eventTypes.length} event types</Badge>
          <Badge tone={(() => { const [a, b] = m.quality.goldenChecks.split(" ")[0].split("/"); return a === b ? "good" : "warn"; })()}>golden self-test {m.quality.goldenChecks}</Badge>
          <Badge tone={m.system.environmentComplete ? "good" : "warn"}>environment {m.system.environmentComplete ? "complete" : "incomplete"}</Badge>
        </div>
      </div>

      <Card title="1 · System">
        <Row k="Live dashboard" v={<A href={m.system.liveUrl}>{m.system.liveUrl}</A>} />
        <Row k="Source code" v={<A href={m.system.repo}>{m.system.repo}</A>} />
        <Row k="Books" v={m.system.books.map((b) => `${b.name} (${b.id}) ${b.start} → ${b.end} · account ${b.account ?? "—"} · ${b.status}`).join("  |  ")} />
        <Row k="Last scheduler tick" v={m.system.lastTickAt ? new Date(m.system.lastTickAt).toUTCString() : "—"} />
        <Row k="Schedulers" v={m.schedulers.join(" · ")} />
      </Card>

      <Card title="2 · API integrations">
        <div className="overflow-x-auto"><table className="tbl w-full"><thead><tr><th>Service</th><th>Used for</th><th>Configuration</th><th>Status</th></tr></thead><tbody>
          {m.integrations.map((i) => <tr key={i.name}><td className="font-medium">{i.name}</td><td>{i.purpose}</td><td className="text-muted">{i.config}</td><td><Badge tone={i.live ? "good" : "warn"}>{i.live ? "live" : "not configured"}</Badge></td></tr>)}
        </tbody></table></div>
      </Card>

      <Card title="3 · Sources of information" sub="Trade = can be the reason for a buy · Context/Gate = informs or blocks, never the reason">
        <div className="overflow-x-auto"><table className="tbl w-full"><thead><tr><th>Source</th><th>Role</th><th>Tier</th><th>Why it is here</th><th>Live status</th><th>Items</th></tr></thead><tbody>
          {m.sources.map((s) => <tr key={s.channel}><td className="font-medium"><A href={s.url}>{s.label}</A></td><td>{s.role}</td><td>{s.tier}</td><td className="text-muted">{s.dropped ? `Dropped: ${s.dropped}` : s.why}</td><td>{s.status}</td><td className="tabular-nums">{s.itemsTotal}</td></tr>)}
        </tbody></table></div>
        <details className="mt-3 text-[13px]"><summary className="cursor-pointer text-muted">Considered and deliberately not used ({m.consideredNotUsed.length})</summary>
          <ul className="mt-2 list-disc pl-5">{m.consideredNotUsed.map((c) => <li key={c.name}><b>{c.name}</b> — {c.why}</li>)}</ul></details>
      </Card>

      <Card title="4 · AI layer">
        {m.aiLayer.map((a) => <Row key={a.step} k={a.step} v={a.detail} />)}
      </Card>

      <Card title={`5 · Scoring model (rules v${m.scoring.version})`} sub={m.scoring.formula}>
        <div className="overflow-x-auto"><table className="tbl w-full"><thead><tr><th>Component</th><th>Max points</th><th>How it is computed</th></tr></thead><tbody>
          {m.scoring.components.map((c) => <tr key={c.part}><td className="font-medium">{c.part}</td><td className="tabular-nums">{c.part === "Adversarial debate" ? "±8" : c.max || "—"}</td><td>{c.how}</td></tr>)}
        </tbody></table></div>
        <div className="mt-3"><Row k="Size bands" v={`Full ${m.scoring.bands.full} · Half ${m.scoring.bands.half} · Near-miss ${m.scoring.bands.nearMiss}`} />
          <Row k="Downgrades" v={m.scoring.downgrades.join("; ")} />
          <Row k="Learning" v={m.scoring.learning} /></div>
      </Card>

      <Card title="6 · Event taxonomy">
        <div className="overflow-x-auto"><table className="tbl w-full"><thead><tr><th>Event type</th><th>Direction</th><th>Default weight</th><th>Default horizon</th></tr></thead><tbody>
          {m.eventTypes.map((e) => <tr key={e.type}><td>{e.label} <span className="text-muted">({e.type})</span></td><td>{e.direction}</td><td className="tabular-nums">{e.defaultWeight ?? "—"}</td><td>{e.horizon ?? "—"}</td></tr>)}
        </tbody></table></div>
      </Card>

      <Card title="7 · Risk gates (every buy must pass all of them)">
        <div className="overflow-x-auto"><table className="tbl w-full"><thead><tr><th>Rule</th><th>What it enforces</th></tr></thead><tbody>
          {m.gates.map((g) => <tr key={g.id}><td className="font-mono">{g.id}</td><td>{g.label}</td></tr>)}
        </tbody></table></div>
      </Card>

      <Card title={`8 · Live risk configuration (config v${m.riskConfig.configVersion})`} sub={m.riskConfig.summary ?? undefined}>
        {Object.entries(m.riskConfig).filter(([k]) => !["configVersion", "summary"].includes(k)).map(([k, v]) => <Row key={k} k={k.replace(/([A-Z])/g, " $1").toLowerCase()} v={String(v)} />)}
      </Card>

      <Card title="9 · Trust, audit and control">
        {m.trust.map((t) => <Row key={t} k="•" v={t} />)}
        <Row k="Control channel" v={m.controlChannel} />
      </Card>

      <Card title="10 · Quality evidence">
        <Row k="Golden self-test" v={<span>{m.quality.goldenChecks} · <A href="/selftest">/selftest</A></span>} />
        <Row k="Unit tests / CI" v={`${m.quality.unitTests}; ${m.quality.ci}`} />
        {Object.entries(m.quality.totals).map(([k, v]) => <Row key={k} k={k.replace(/([A-Z])/g, " $1").toLowerCase()} v={v.toLocaleString()} />)}
      </Card>

      <Card title="11 · Where to look">
        <div className="overflow-x-auto"><table className="tbl w-full"><tbody>
          {m.pages.map((p) => <tr key={p.path}><td className="font-mono"><A href={p.path}>{p.path}</A></td><td>{p.what}</td></tr>)}
        </tbody></table></div>
      </Card>
    </div>
  );
}
