import { createHmac } from "crypto";
import { db, schema } from "./db/client";
import { ensureBooks, ensureConfigV1, kvGet, kvSet } from "./store";
import { ensureChannels } from "./sources/registry";
import { DEFAULT_WEIGHTS } from "./rules/read";
import { env } from "./env";

export const FAMILY_SHARES = [12, 10, 9, 9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4];
export const REP_FAMILY = "F-07";

export function familyToken(id: string) {
  return createHmac("sha256", env("FAMILY_TOKEN_SECRET", "dev-secret")).update(id).digest("hex").slice(0, 16);
}

export async function seedOnce() {
  const s = await kvGet<string>("seeded:v1");
  if (s) return false;
  await ensureBooks();
  await ensureConfigV1();
  await ensureChannels();
  await db().insert(schema.families).values(FAMILY_SHARES.map((p, i) => ({ id: `F-${String(i + 1).padStart(2, "0")}`, name: `Family ${String(i + 1).padStart(2, "0")}`, sharePct: p }))).onConflictDoNothing();
  await db().insert(schema.eventTypeStats).values(Object.entries(DEFAULT_WEIGHTS).map(([type, w]) => ({ type, defaultWeight: w }))).onConflictDoNothing();
  await kvSet("seeded:v1", new Date().toISOString());
  return true;
}
