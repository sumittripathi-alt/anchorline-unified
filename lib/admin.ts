// Shared admin session check (cookie set by /admin login). Used to gate writes from the public dashboard.
import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "crypto";
import { env } from "./env";

export const adminSign = () => createHmac("sha256", env("ADMIN_PASSWORD", "") + env("CRON_SECRET", "")).update("admin").digest("hex");

export async function isAdmin() {
  if (!env("ADMIN_PASSWORD")) return false;
  const c = (await cookies()).get("anc_admin")?.value ?? "";
  const want = adminSign();
  return c.length === want.length && timingSafeEqual(Buffer.from(c), Buffer.from(want));
}
