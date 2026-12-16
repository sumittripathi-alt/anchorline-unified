// Small shared DB helpers: kv, locks, config versions, flags, books, audit.
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "./db/client";
import { ConfigSchema, defaultConfig, type PilotConfig } from "./config/schema";
import { env, startEquity } from "./env";

export async function kvGet<T>(key: string): Promise<{ value: T; updatedAt: Date } | null> {
  const r = await db().select().from(schema.kv).where(eq(schema.kv.key, key)).limit(1);
  return r[0] ? { value: r[0].value as T, updatedAt: r[0].updatedAt as Date } : null;
}
export async function kvSet(key: string, value: unknown) {
  await db().insert(schema.kv).values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.kv.key, set: { value, updatedAt: new Date() } });
}

/** Lease lock (HTTP driver has no session advisory locks): atomic UPDATE with expiry. */
export async function acquireLock(key: string, holder: string, seconds: number): Promise<boolean> {
  await db().insert(schema.locks).values({ key, holder: null, expiresAt: new Date(0) }).onConflictDoNothing();
  const r = await db().execute(sql`UPDATE locks SET holder = ${holder}, expires_at = now() + make_interval(secs => ${seconds})
    WHERE key = ${key} AND (expires_at IS NULL OR expires_at < now()) RETURNING key`);
  return (r.rows?.length ?? 0) > 0;
}
export async function releaseLock(key: string, holder: string) {
  await db().execute(sql`UPDATE locks SET expires_at = now() - interval '1 second' WHERE key = ${key} AND holder = ${holder}`);
}

export async function audit(actor: string, action: string, detail: unknown = {}) {
  try { await db().insert(schema.auditLog).values({ actor, action, detail }); } catch { /* never block */ }
}

// ---------- config versions ----------
export type ConfigRow = { version: number; params: PilotConfig; effectiveAt: Date; summary: string | null; sourceEmailId: number | null };

export async function ensureConfigV1() {
  const r = await db().select({ v: schema.configVersions.version }).from(schema.configVersions).limit(1);
  if (r.length) return;
  await db().insert(schema.configVersions).values({
    version: 1, params: defaultConfig(env("PILOT_END_DATE", "2026-12-23")), summary: "v1 — pilot defaults from the brief",
    actor: "system",
  }).onConflictDoNothing();
}

/** The config in force now (latest version whose effective_at ≤ now). */
export async function currentConfig(at: Date = new Date()): Promise<ConfigRow> {
  const rows = await db().select().from(schema.configVersions)
    .where(sql`${schema.configVersions.effectiveAt} <= ${at.toISOString()}`)
    .orderBy(desc(schema.configVersions.version)).limit(1);
  if (!rows[0]) {
    await ensureConfigV1();
    return currentConfig(at);
  }
  const r = rows[0];
  const merged = { ...defaultConfig(env("PILOT_END_DATE", "2026-12-23")), ...(r.params as object) };
  const parsed = ConfigSchema.safeParse(merged);
  return {
    version: r.version,
    params: parsed.success ? parsed.data : (merged as PilotConfig),
    effectiveAt: r.effectiveAt as Date,
    summary: r.summary,
    sourceEmailId: r.sourceEmailId,
  };
}

export async function allConfigVersions() {
  return db().select().from(schema.configVersions).orderBy(desc(schema.configVersions.version));
}

export async function createConfigVersion(params: PilotConfig, opts: { summary: string; sourceEmailId?: number | null; effectiveAt?: Date; changes?: unknown; actor: string }) {
  const latest = await db().select({ v: schema.configVersions.version }).from(schema.configVersions)
    .orderBy(desc(schema.configVersions.version)).limit(1);
  const version = (latest[0]?.v ?? 0) + 1;
  await db().insert(schema.configVersions).values({
    version, params, summary: opts.summary, sourceEmailId: opts.sourceEmailId ?? null,
    effectiveAt: opts.effectiveAt ?? new Date(), changes: opts.changes ?? null, actor: opts.actor,
  });
  await audit(opts.actor, "config_version_created", { version, summary: opts.summary });
  // Hash-chained record of every conditions change (Karthik email, admin, presets) — see lib/audit/ledger.ts
  const { safeAudit } = await import("./audit/ledger");
  await safeAudit({
    actor: opts.actor, eventType: "config_change", entityType: "config_version", entityId: String(version),
    severity: opts.actor === "karthik_email" ? "WARN" : "INFO",
    summary: `Conditions v${version}: ${opts.summary}`.slice(0, 480),
    payload: { version, sourceEmailId: opts.sourceEmailId ?? null, effectiveAt: (opts.effectiveAt ?? new Date()).toISOString(), changes: (opts.changes ?? null) as unknown },
  });
  return version;
}

// ---------- feature flags ----------
export const DEFAULT_FLAGS: Record<string, boolean> = {
  ai_enabled: true, entries_enabled: true, reports_enabled: true, shadow_enabled: true,
  second_opinion_enabled: true, ask_enabled: true, inbox_enabled: true,
  // P0-5: optional score feeds. Off → their points leave the maximum and scores are rescaled out of what's available.
  insider_feed_enabled: false, attention_feed_enabled: false,
};
export async function flags(): Promise<Record<string, boolean>> {
  const rows = await db().select().from(schema.featureFlags);
  const out = { ...DEFAULT_FLAGS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}
export async function setFlag(key: string, value: boolean, actor: string) {
  await db().insert(schema.featureFlags).values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.featureFlags.key, set: { value, updatedAt: new Date() } });
  await audit(actor, "flag_set", { key, value });
}

// ---------- books ----------
export type Book = typeof schema.books.$inferSelect;

export async function ensureBooks() {
  const se = startEquity();
  await db().insert(schema.books).values([
    { id: "X", name: "Practice", startDate: env("PRACTICE_START_DATE", "2026-12-15"), endDate: env("PRACTICE_END_DATE", "2026-12-18"), startEquity: se },
    { id: "P", name: "Pilot", startDate: env("PILOT_START_DATE", "2026-12-17"), endDate: env("PILOT_END_DATE", "2026-12-23"), startEquity: se },
  ]).onConflictDoNothing();
}

export async function getBooks(): Promise<Book[]> {
  const rows = await db().select().from(schema.books).orderBy(schema.books.id);
  if (!rows.length) { await ensureBooks(); return getBooks(); }
  // Explicit env overrides win over the dates seeded at first run (e.g. moving the Pilot start earlier).
  let changed = false;
  for (const b of rows) {
    const pre = b.id === "P" ? "PILOT" : "PRACTICE";
    const start = process.env[`${pre}_START_DATE`]?.trim(); const end = process.env[`${pre}_END_DATE`]?.trim();
    const set: Partial<Pick<Book, "startDate" | "endDate">> = {};
    if (start && /^\d{4}-\d{2}-\d{2}$/.test(start) && start !== b.startDate) set.startDate = start;
    if (end && /^\d{4}-\d{2}-\d{2}$/.test(end) && end !== b.endDate) set.endDate = end;
    if (Object.keys(set).length) {
      await db().update(schema.books).set(set).where(eq(schema.books.id, b.id));
      await audit("system", "book_dates_override", { book: b.id, from: { start: b.startDate, end: b.endDate }, to: set });
      changed = true;
    }
  }
  return changed ? db().select().from(schema.books).orderBy(schema.books.id) : rows;
}

/** Effective end date: the pilot book's end can be extended by Karthik (pilot_end_date). */
export function bookEnd(book: Book, cfg: PilotConfig) {
  if (book.id === "P") return cfg.pilot_end_date > book.endDate ? cfg.pilot_end_date : cfg.pilot_end_date;
  return book.endDate;
}

export async function latestFx(): Promise<{ rate: number; source: string; date: string | null }> {
  const r = await db().select().from(schema.fxDaily).orderBy(desc(schema.fxDaily.date)).limit(1);
  if (r[0]) return { rate: r[0].usdInr, source: r[0].source, date: r[0].date };
  return { rate: Number(env("USD_INR_RATE", "84.5")), source: "fallback (USD_INR_RATE)", date: null };
}

// ---------- P0-3: rehearsal versions never stay in the live timeline ----------
/** Move every condition version created by the grader rehearsal (rehearsal email or actor "rehearsal") above
 *  `afterVersion` into config_archive. Returns the archived original version numbers. */
export async function archiveRehearsalVersions(label: string, afterVersion = 1) {
  const rows = await db().execute(sql`SELECT c.* FROM config_versions c LEFT JOIN emails_in e ON e.id = c.source_email_id
    WHERE c.version > ${afterVersion} AND (e.rehearsal = true OR c.actor = 'rehearsal') ORDER BY c.version`);
  const list = (rows.rows ?? []) as { version: number; params: unknown; source_email_id: number | null; created_at: string | null; effective_at: string | null; summary: string | null; changes: unknown; actor: string | null }[];
  for (const r of list) {
    await db().insert(schema.configArchive).values({ originalVersion: r.version, params: r.params as object, sourceEmailId: r.source_email_id, createdAt: r.created_at ? new Date(r.created_at) : null,
      effectiveAt: r.effective_at ? new Date(r.effective_at) : null, summary: r.summary, changes: r.changes as object, actor: r.actor, label });
    await db().delete(schema.configVersions).where(eq(schema.configVersions.version, r.version));
  }
  if (list.length) await audit("system", "config_versions_archived", { label, versions: list.map((r) => r.version) });
  return list.map((r) => r.version);
}

export async function archivedConfigVersions() {
  return db().select().from(schema.configArchive).orderBy(desc(schema.configArchive.originalVersion), desc(schema.configArchive.id));
}
