/**
 * Tamper-Evident SHA-256 Hash-Chained Audit Ledger (merged from Anchorline v1 + v2).
 *
 * Every critical operational event (order submission, fill, risk veto, Karthik email
 * config change, Bayesian source trust update, AI feedback entry) is appended with
 * entryHash = SHA-256(seq | prevHash | actor | eventType | entityType | entityId | summary | payloadJson).
 */
import { createHash } from "crypto";
import { asc, desc } from "drizzle-orm";
import { db, schema } from "../db/client";

export const GENESIS_HASH = "0".repeat(64);

type AuditHashInput = {
  seq: number;
  prevHash: string;
  actor: string;
  eventType: string;
  entityType: string;
  entityId: string;
  summary: string;
  payload: unknown;
};

/**
 * Canonical JSON: object keys sorted at every depth, Dates as ISO strings, undefined dropped.
 * Postgres jsonb does NOT preserve key order, so hashing plain JSON.stringify(payload) would never re-verify
 * once the row is read back. Canonicalising makes the hash independent of storage.
 */
export function canonicalJson(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (x instanceof Date) return x.toISOString();
    if (Array.isArray(x)) return x.map((i) => (i === undefined ? null : norm(i)));
    if (x && typeof x === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(x as Record<string, unknown>).sort()) {
        const val = (x as Record<string, unknown>)[k];
        if (val !== undefined) out[k] = norm(val);
      }
      return out;
    }
    return x;
  };
  return JSON.stringify(norm(v));
}

export function computeAuditHash(input: AuditHashInput): string {
  const canonical = canonicalJson({
    seq: input.seq,
    prevHash: input.prevHash,
    actor: input.actor,
    eventType: input.eventType,
    entityType: input.entityType,
    entityId: input.entityId,
    summary: input.summary,
    payload: input.payload ?? {},
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Pre-canonical hash (insertion-order JSON). Only used to keep verifying rows written before the fix. */
function legacyAuditHash(input: AuditHashInput): string {
  return createHash("sha256").update(JSON.stringify({
    seq: input.seq, prevHash: input.prevHash, actor: input.actor, eventType: input.eventType,
    entityType: input.entityType, entityId: input.entityId, summary: input.summary, payload: input.payload ?? {},
  })).digest("hex");
}

export async function recordAuditEvent(opts: {
  actor: string;
  eventType: string;
  entityType: string;
  entityId: string;
  severity?: "INFO" | "WARN" | "CRITICAL";
  summary: string;
  payload?: Record<string, unknown>;
}) {
  const latest = await db()
    .select()
    .from(schema.auditChain)
    .orderBy(desc(schema.auditChain.seq))
    .limit(1);

  const prev = latest[0];
  const nextSeq = (prev?.seq ?? 0) + 1;
  const prevHash = prev?.entryHash ?? GENESIS_HASH;
  const payload = JSON.parse(canonicalJson(opts.payload ?? {})) as Record<string, unknown>;
  const summary = opts.summary.slice(0, 500);

  const entryHash = computeAuditHash({
    seq: nextSeq,
    prevHash,
    actor: opts.actor,
    eventType: opts.eventType,
    entityType: opts.entityType,
    entityId: opts.entityId,
    summary,
    payload,
  });

  const [inserted] = await db()
    .insert(schema.auditChain)
    .values({
      seq: nextSeq,
      prevHash,
      entryHash,
      actor: opts.actor,
      eventType: opts.eventType,
      entityType: opts.entityType,
      entityId: opts.entityId,
      severity: opts.severity ?? "INFO",
      summary,
      payload,
    })
    .returning();

  return inserted;
}

/**
 * Fire-and-forget-safe wrapper for the trading/inbox/learning hot paths: never throws, and retries when two overlapping
 * ticks race for the same `seq` (unique constraint) so the chain stays gap-free and linear.
 */
export async function safeAudit(opts: Parameters<typeof recordAuditEvent>[0]) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await recordAuditEvent(opts);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (!/duplicate key|unique/i.test(msg)) return null;
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 120));
    }
  }
  return null;
}

export async function verifyAuditChain(): Promise<{
  verified: boolean;
  entries: number;
  brokenAtSeq: number | null;
  latestHash: string;
}> {
  const rows = await db()
    .select()
    .from(schema.auditChain)
    .orderBy(asc(schema.auditChain.seq));

  let expectedPrev = GENESIS_HASH;
  for (const row of rows) {
    if (row.prevHash !== expectedPrev) {
      return {
        verified: false,
        entries: rows.length,
        brokenAtSeq: row.seq,
        latestHash: expectedPrev,
      };
    }
    const fields: AuditHashInput = {
      seq: row.seq,
      prevHash: row.prevHash,
      actor: row.actor,
      eventType: row.eventType,
      entityType: row.entityType,
      entityId: row.entityId,
      summary: row.summary,
      payload: row.payload,
    };
    if (computeAuditHash(fields) !== row.entryHash && legacyAuditHash(fields) !== row.entryHash) {
      return {
        verified: false,
        entries: rows.length,
        brokenAtSeq: row.seq,
        latestHash: expectedPrev,
      };
    }
    expectedPrev = row.entryHash;
  }

  return {
    verified: true,
    entries: rows.length,
    brokenAtSeq: null,
    latestHash: expectedPrev,
  };
}

export async function recentAuditEvents(limit = 50) {
  return db()
    .select()
    .from(schema.auditChain)
    .orderBy(desc(schema.auditChain.seq))
    .limit(limit);
}
