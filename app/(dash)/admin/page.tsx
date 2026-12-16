import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createHmac, timingSafeEqual } from "crypto";
import { env } from "@/lib/env";
import { flags, setFlag, kvSet, audit } from "@/lib/store";
import { PageHead, Card, Chip } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false } };

const sign = () => createHmac("sha256", env("ADMIN_PASSWORD", "") + env("CRON_SECRET", "")).update("admin").digest("hex");

async function isAdmin() {
  if (!env("ADMIN_PASSWORD")) return false;
  const c = (await cookies()).get("anc_admin")?.value ?? "";
  const want = sign();
  return c.length === want.length && timingSafeEqual(Buffer.from(c), Buffer.from(want));
}

async function login(form: FormData) {
  "use server";
  const pw = String(form.get("password") ?? "");
  const want = env("ADMIN_PASSWORD");
  if (want && pw.length === want.length && timingSafeEqual(Buffer.from(pw), Buffer.from(want))) {
    (await cookies()).set("anc_admin", sign(), { httpOnly: true, secure: true, sameSite: "strict", maxAge: 3600, path: "/" });
    await audit("admin", "login", {});
  }
  redirect("/admin");
}

async function toggle(form: FormData) {
  "use server";
  if (!(await isAdmin())) redirect("/admin");
  const key = String(form.get("key")); const value = String(form.get("value")) === "true";
  await setFlag(key, value, "admin");
  revalidatePath("/admin");
}

async function forceExit(form: FormData) {
  "use server";
  if (!(await isAdmin())) redirect("/admin");
  const t = String(form.get("ticker") ?? "").toUpperCase().trim();
  if (/^[A-Z.]{1,6}$/.test(t)) { await kvSet("force_exit", [t]); await audit("admin", "force_exit", { ticker: t }); }
  revalidatePath("/admin");
}

export default async function AdminPage() {
  if (!(await isAdmin())) {
    return (
      <div className="mx-auto max-w-sm">
        <PageHead title="Admin" sub="Operator controls. Not needed for any judge path — conditions change only by Karthik's email." />
        <Card>
          <form action={login} className="flex gap-2"><input type="password" name="password" placeholder="Admin password" className="flex-1" autoComplete="current-password" /><button className="btn btn-primary btn-sm">Sign in</button></form>
        </Card>
      </div>
    );
  }
  const fl = await flags();
  return (
    <div className="space-y-5">
      <PageHead title="Admin" sub="Every action here is written to the audit log." />
      <Card title="Feature flags">
        <div className="flex flex-wrap gap-3">
          {Object.entries(fl).map(([k, v]) => (
            <form key={k} action={toggle} className="flex items-center gap-2 rounded-lg border border-line p-2 pl-3">
              <span className="text-[13px]">{k}</span><Chip tone={v ? "good" : "bad"}>{v ? "on" : "off"}</Chip>
              <input type="hidden" name="key" value={k} /><input type="hidden" name="value" value={String(!v)} />
              <button className="chip">{v ? "Turn off" : "Turn on"}</button>
            </form>
          ))}
        </div>
      </Card>
      <Card title="Force exit" sub="Sells one ticker in both books at the next market tick (operator emergency only).">
        <form action={forceExit} className="flex gap-2"><input name="ticker" placeholder="Ticker" className="w-32" /><button className="btn btn-primary btn-sm">Queue exit</button></form>
      </Card>
      <Card title="Calibration" sub="Run locally: npm run calibrate (rules-only replay of 90 days of Alpaca news; no AI cost). Results appear on the Calibration tab.">
        <div className="text-[13px] text-muted">Report preview: /api/report?key=CRON_SECRET&amp;book=X</div>
      </Card>
    </div>
  );
}
