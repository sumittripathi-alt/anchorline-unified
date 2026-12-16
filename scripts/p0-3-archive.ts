// P0-3 one-off (idempotent): move the 15 Dec grader-rehearsal condition versions to the archive, then record the
// calibration as live v2 so the timeline reads v1 (brief defaults) → v2 (calibration).
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
(async () => {
  const { archiveRehearsalVersions, createConfigVersion, currentConfig, allConfigVersions } = await import("../lib/store");
  const { db, schema } = await import("../lib/db/client");
  const { desc } = await import("drizzle-orm");
  const moved = await archiveRehearsalVersions("Grader rehearsal 15 Dec (runs 1–2)");
  console.log("archived versions:", moved.join(", ") || "none");
  const live = await allConfigVersions();
  if (live.some((v) => v.actor === "calibration")) { console.log("calibration version already present"); process.exit(0); }
  const run = (await db().select().from(schema.calibrationRuns).orderBy(desc(schema.calibrationRuns.ranAt)).limit(1))[0];
  type Row = { type: string; n: number; oldWeight: number; newWeight: number; applied: boolean };
  const rows = (((run?.results as { rows?: Row[] })?.rows) ?? []).filter((r) => r.n >= 15);
  const cur = await currentConfig();
  const weights = rows.map((r) => `${r.type} ${r.oldWeight}→${r.newWeight}`).join(", ");
  const v = await createConfigVersion(cur.params, {
    actor: "calibration",
    summary: `Calibration (16 Dec): event-type weights from a 90-day rules-only replay (${weights}); scoring rules v2 — corroboration check across publishers, no −10 score penalty on risk-off days (sizes still halved), near-miss = within 15 points of the bar. Thresholds unchanged (60/70); risk parameters unchanged.`,
    changes: { calibrationRun: run?.id ?? null, weights: rows.map((r) => ({ type: r.type, before: r.oldWeight, after: r.newWeight, n: r.n })), rules: ["corroboration_check", "no_riskoff_score_penalty", "near_miss_band_15"], thresholds: { half: cur.params.entry_threshold_half, full: cur.params.entry_threshold_full } },
  });
  console.log(`live timeline now: ${(await allConfigVersions()).map((x) => `v${x.version}`).reverse().join(" → ")} (created v${v})`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
