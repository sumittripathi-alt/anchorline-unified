// npx tsx scripts/replay-v2.ts [hours=24] [half full]  → prints and stores kv "replay:v2" (shown on /calibration)
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });
(async () => {
  const { replayV2 } = await import("../lib/replay");
  const { kvSet } = await import("../lib/store");
  const hours = Number(process.argv[2] || 24);
  const nums = process.argv.slice(3).filter((a) => /^\d+(\.\d+)?$/.test(a)).map(Number);
  const th = nums.length === 2 ? { half: nums[0], full: nums[1] } : undefined;
  const r = await replayV2(hours, th);
  if (!process.argv.includes("--no-store")) await kvSet("replay:v2", r);
  console.log(JSON.stringify({ ...r, top: r.top.map((t) => `${t.ticker} ${t.type} ${t.oldScore.toFixed(1)}→${t.newScore.toFixed(1)} ${t.newBand} corr ${t.corrOld}→${t.corrNew} ${t.matched.join("+")}`) }, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
