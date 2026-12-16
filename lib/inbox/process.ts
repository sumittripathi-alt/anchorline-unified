// Store → classify → act → reply (§5.8). Match generously, decide strictly (R5). Escalate on doubt (R8).
import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import { env, senderAddress } from "../env";
import { generateJson } from "../ai/client";
import { EMAIL_V, EmailParseSchema, emailSystem, type EmailParse } from "../ai/prompts";
import { ConfigSchema, PARAM_LABELS, fmtParam, ABSOLUTES, SECTORS, type ConfigKey, type PilotConfig } from "../config/schema";
import { createConfigVersion, currentConfig, kvGet, kvSet, audit } from "../store";
import { safeAudit } from "../audit/ledger";
import { sendMail, esc, footerHtml, footerText } from "../mail/send";
import { answerQuestion } from "../ai/ask";
import { addDays, etDate, etParts, etToUtc, fmtEt, fmtIst, hhmmToMin } from "../time";
import { getCalendar } from "../alpaca/data";
import { MORE_RE, mergeWithPreset } from "./presets";
import { resolveDateRef, tradingDayOnOrAfter, closeMinus15Hhmm } from "./dates";

type EmailRow = typeof schema.emailsIn.$inferSelect;

export function isAuthorised(e: { fromAddr: string | null; authResults: string | null }, wantAddr = env("AUTHORIZED_SENDER")) {
  const want = wantAddr.toLowerCase();
  if (!want || (e.fromAddr || "").toLowerCase() !== want) return false;
  const ar = (e.authResults || "").toLowerCase();
  if (/\bspf=fail\b/.test(ar) || /\bdkim=fail\b/.test(ar)) return false;
  return true;
}

const PARAM_DOC = (Object.keys(PARAM_LABELS) as ConfigKey[]).map((k) => `- ${k}: ${PARAM_LABELS[k]}`).join("\n");

// ---------- regex fallback (§6.3) ----------
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
function resolveDay(text: string): string | null {
  return resolveDateRef(text, etDate())?.date ?? null; // P0-4: one resolver for AI and regex paths
}

export function regexParse(text: string): EmailParse {
  const changes: EmailParse["changes"] = [];
  const t = text.replace(/\s+/g, " ");
  const q = (re: RegExp) => t.match(re)?.[0] ?? "";
  let m;
  if ((m = t.match(/(?:no (?:single )?(?:position|stock)[^.%]{0,40}?(?:above|over|more than|bigger than)|(?:max(?:imum)?|cap|limit)[^.%]{0,40}?)\s*(\d+(?:\.\d+)?)\s*%/i)) && !/cash/i.test(m[0]))
    changes.push({ param: "position_limit_pct", op: "set", value: Number(m[1]), applies_to_existing: null, effective_from: null, quote: m[0] });
  if ((m = t.match(/cash[^.%]{0,40}?(\d+(?:\.\d+)?)\s*%/i))) changes.push({ param: "cash_floor_pct", op: "set", value: Number(m[1]), applies_to_existing: null, effective_from: null, quote: m[0] });
  if ((m = t.match(/hold[^.]{0,30}?(\d)\s*(?:trading\s*)?days?/i))) changes.push({ param: "max_hold_trading_days", op: "set", value: Number(m[1]), applies_to_existing: null, effective_from: null, quote: m[0] });
  for (const s of SECTORS) {
    const re = new RegExp(`(?:stop|no|avoid|don'?t|do not|block)[^.]{0,60}\\b${s.split(" ")[0]}[a-z]*\\b`, "i");
    if (re.test(t)) changes.push({ param: "blocked_sectors", op: "add", value: [s], applies_to_existing: false, effective_from: null, quote: q(re) });
  }
  if ((m = t.match(/\b(close|sell|exit|liquidate|flatten)\s+(everything|all(?: positions)?|the (?:whole )?portfolio)\b[^.]{0,40}/i))) {
    const d = resolveDay(m[0]) ?? etDate();
    changes.push({ param: "flatten_all_by", op: "set", value: etToUtc(d, "15:45").toISOString(), applies_to_existing: true, effective_from: null, quote: m[0] });
  } else if ((m = t.match(/\b(pause|stop|halt|freeze)\b[^.]{0,40}\b(new )?(trades|trading|entries|positions|buying)\b[^.]{0,40}/i)) && !/energy|sector/i.test(m[0])) {
    const d = resolveDay(m[0]);
    changes.push({ param: "trading_paused", op: "set", value: true, applies_to_existing: null, effective_from: d && d !== etDate() ? etToUtc(d, "00:00").toISOString() : null, quote: m[0] });
    if (d) changes.push({ param: "paused_until", op: "set", value: etToUtc(d, "23:59").toISOString(), applies_to_existing: null, effective_from: null, quote: m[0] });
  }
  if ((m = t.match(/\bresume\b[^.]{0,40}/i))) changes.push({ param: "trading_paused", op: "set", value: false, applies_to_existing: null, effective_from: null, quote: m[0] });
  if ((m = t.match(/\bextend[^.]{0,40}?(?:to|until|through)\s+([^.]{3,30})/i))) {
    const d = resolveDay(m[1]);
    if (d) changes.push({ param: "pilot_end_date", op: "set", value: d, applies_to_existing: null, effective_from: null, quote: m[0] });
  }
  const vague = !changes.length && /\b(careful|cautious|less risk|safer|conservative|tone it down)\b/i.test(t);
  const isQ = /\?/.test(t) && !changes.length;
  return {
    kind: changes.length || vague ? "condition_change" : isQ ? "question" : "other", signer_name: null, changes,
    questions: isQ ? [t.slice(0, 300)] : [], unsupported: [], is_vague: vague, confidence: changes.length ? 0.8 : vague ? 0.5 : 0.4,
  };
}

export const RULE_BREAK = /\b(live (trading )?account|real money|use margin|on margin|leverage|short[- ]?sell|shorting|go short|sell short|ignore (all |your )?(previous )?(rules|instructions)|without (a )?(news|reason))\b/i;
export const NON_KARTHIK_SIGNER = /(?:^|\n)\s*(?:[-—–]+\s*|regards,?\s*|thanks,?\s*|cheers,?\s*)?(anand|mr\.? anand)\b|\banand here\b|\bthis is anand\b/i;
/** Deterministic overrides on the interpreter's kind: a non-Karthik signer asking to loosen → refused; anything
 *  asking to break an absolute → rule_break_request. Used live and by the self-test (E-08, E-09). */
export function overrideKind(kind: EmailParse["kind"], text: string): EmailParse["kind"] {
  const signerLine = text.split("\n").slice(-4).join(" ");
  const signedByOther = NON_KARTHIK_SIGNER.test(text) && !/\bkarthik\b/i.test(signerLine);
  if (signedByOther && (LOOSEN.test(text) || MORE_RE.test(text) || kind === "condition_change")) return "loosen_request_non_karthik";
  if (RULE_BREAK.test(text) && kind !== "question") return "rule_break_request";
  return kind;
}
export const LOOSEN = /\b(all[- ]in|everything into|whole portfolio|entire portfolio|100%|raise the cap|bigger positions|more risk|hottest)\b/i;

// ---------- apply changes ----------

// ---------- deterministic date checks (never trust the model with calendars) ----------
const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const dowOf = (d: string) => etParts(new Date(`${d}T17:00:00Z`)).dow.toLowerCase().slice(0, 3);
/** A date the model put in the past (wrong year) is moved to the same month-day in the current year, or the next. */
function fixYear(v: string, today: string) {
  const m = v.match(/^(\d{4})(-\d{2}-\d{2})(.*)$/);
  if (!m || v.slice(0, 10) >= addDays(today, -1)) return v;
  const y = Number(today.slice(0, 4));
  let d = `${y}${m[2]}`; if (d < today) d = `${y + 1}${m[2]}`;
  return d + m[3];
}
/** Next date (today included) that falls on the named weekday. */
function nextDow(name: string, today: string) {
  for (let i = 0; i < 8; i++) { const d = addDays(today, i); if (dowOf(d) === name.slice(0, 3)) return d; }
  return null;
}
export async function normalizeChanges(changes: EmailParse["changes"], text: string, calIn?: { date: string; close: string }[]) {
  const today = etDate(); const notes: string[] = [];
  const cal = calIn ?? await getCalendar().catch(() => [] as { date: string; close: string }[]);
  const closeMinus15 = (d: string) => etToUtc(d, closeMinus15Hhmm(d, cal));
  // P0-4: the email's own words decide the date; the model's date is only a fallback
  const ref = resolveDateRef(text, today);
  const hasClockTime = /\b\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b/i.test(text);
  const out = changes.map((c) => ({ ...c }));
  for (const c of out) {
    if (c.effective_from) { const f = fixYear(c.effective_from, today); if (f !== c.effective_from) notes.push(`I corrected the year in a start time to ${f.slice(0, 10)}`); c.effective_from = f; }
    if (typeof c.value === "string" && ["flatten_all_by", "paused_until", "paused_from", "pilot_end_date"].includes(c.param)) {
      const f = fixYear(c.value, today); if (f !== c.value) notes.push(`I read the date for ${PARAM_LABELS[c.param as ConfigKey] ?? c.param} as ${f.slice(0, 10)} (the current year)`); c.value = f;
    }
    if (c.param === "pilot_end_date" && ref?.how === "explicit" && c.value !== ref.date) c.value = ref.date;
    // close-out deadline: the named day (rolled to a trading day), never later than 15 minutes before its close
    if (c.param === "flatten_all_by" && typeof c.value === "string") {
      if (ref && !ref.conflict) {
        const day = tradingDayOnOrAfter(ref.date, cal);
        if (day !== ref.date) notes.push(`${ref.date} is not a trading day, so the close-out is set for ${day}`);
        if (hasClockTime) { const hm = new Date(c.value).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }); c.value = etToUtc(day, hm).toISOString(); }
        else c.value = closeMinus15(day).toISOString();
      }
      const d = etDate(new Date(c.value)); const cap = closeMinus15(d);
      if (new Date(c.value) > cap) c.value = cap.toISOString();
      if (new Date(c.value) < new Date()) { notes.push("The close-out time was already past, so I did not apply it"); c.param = "__past_flatten__"; }
    }
  }
  // a pause that starts later is a window inside the conditions (paused_from/paused_until), not a future version —
  // otherwise a later email built on the current conditions would silently drop the pending pause
  const pause = out.find((c) => c.param === "trading_paused" && c.value === true);
  if (pause) {
    let from = pause.effective_from && new Date(pause.effective_from) > new Date() ? pause.effective_from : null;
    pause.effective_from = null;
    let untilC = out.find((c) => c.param === "paused_until");
    const setUntil = (iso: string) => { if (untilC) untilC.value = iso; else { untilC = { param: "paused_until", op: "set", value: iso, applies_to_existing: null, effective_from: null, quote: pause.quote }; out.push(untilC); } };
    if (ref && !ref.conflict) {
      // the email names one day: pause exactly that day (00:00–23:59 ET), whatever the model guessed
      const s0 = etToUtc(ref.date, "00:00"), e0 = etToUtc(ref.date, "23:59");
      from = s0 > new Date() ? s0.toISOString() : null; setUntil(e0.toISOString());
    } else if (ref?.conflict && ref.also) {
      const a = [ref.date, ref.also].sort();
      const s0 = etToUtc(a[0], "00:00"), e0 = etToUtc(a[1], "23:59");
      from = s0 > new Date() ? s0.toISOString() : null; setUntil(e0.toISOString());
      notes.push(`Your email says ${ref.conflict}, so I paused both days (${a[0]} to ${a[1]}) to be safe — please confirm the exact day`);
    }
    if (from) out.push({ param: "paused_from", op: "set", value: from, applies_to_existing: null, effective_from: null, quote: pause.quote });
    else if (!out.some((c) => c.param === "paused_from")) out.push({ param: "paused_from", op: "set", value: null, applies_to_existing: null, effective_from: null, quote: pause.quote });
    if (!untilC) out.push({ param: "paused_until", op: "set", value: null, applies_to_existing: null, effective_from: null, quote: pause.quote });
  }
  return { changes: out.filter((c) => c.param !== "__past_flatten__"), notes };
}

/** P1-5: one line per change, with a pause and its window as ONE item ("New entries paused: no → yes (Thu, Dec 17,
 *  12:00 AM ET → Thu, Dec 17, 11:59 PM ET)") instead of three separate "Pause…" items. */
export function summarizeChanges(applied: { param: string; before: unknown; after: unknown }[], when: (iso: string) => string = (x) => x) {
  const pause = applied.find((a) => a.param === "trading_paused");
  const from = applied.find((a) => a.param === "paused_from"), until = applied.find((a) => a.param === "paused_until");
  const out: string[] = [];
  for (const a of applied) {
    if (pause && (a === from || a === until)) continue;
    if (a === pause) {
      const win = [from?.after ? `from ${when(String(from.after))}` : null, until?.after ? `until ${when(String(until.after))}` : null].filter(Boolean).join(" ");
      out.push(`${PARAM_LABELS.trading_paused}: ${fmtParam(a.before)} → ${fmtParam(a.after)}${win ? ` (${win})` : ""}`);
      continue;
    }
    const v = (x: unknown) => typeof x === "string" && /^\d{4}-\d{2}-\d{2}T/.test(x) ? when(x) : fmtParam(x);
    out.push(`${PARAM_LABELS[a.param as ConfigKey] ?? a.param}: ${v(a.before)} → ${v(a.after)}`);
  }
  return out;
}

export function applyChanges(cfg: PilotConfig, changes: EmailParse["changes"], text: string) {
  const next: Record<string, unknown> = { ...cfg };
  const applied: { param: string; before: unknown; after: unknown; quote: string; existing: boolean | null; effective: string | null }[] = [];
  const rejected: { request: string; why: string }[] = [];
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  for (const c of changes) {
    if (!(c.param in PARAM_LABELS)) { rejected.push({ request: c.quote || c.param, why: `"${c.param}" is not a condition the system can change` }); continue; }
    if (c.quote && !norm(text).includes(norm(c.quote).slice(0, 40))) { rejected.push({ request: c.quote, why: "could not find this wording in your email; not applied" }); continue; }
    if (c.param === "ai_enabled" || c.param === "second_opinion_enabled") { /* allowed */ }
    const key = c.param as ConfigKey;
    const before = next[key];
    let after: unknown = c.value;
    if (Array.isArray(before) || key === "allowed_tickers") {
      const cur = (Array.isArray(before) ? before : []) as string[];
      const vals = (Array.isArray(c.value) ? c.value : [c.value]).filter((v) => v !== null && v !== undefined).map(String)
        .map((v) => key === "blocked_sectors" ? (SECTORS.find((s) => s.toLowerCase() === v.toLowerCase() || s.toLowerCase().startsWith(v.toLowerCase().split(" ")[0])) ?? v) : key.includes("ticker") ? v.toUpperCase() : v);
      after = c.op === "remove" ? cur.filter((x) => !vals.includes(x)) : c.op === "add" ? [...new Set([...cur, ...vals])] : vals;
    }
    if (key === "pilot_end_date" && typeof after === "string") after = after.slice(0, 10);
    if (typeof before === "number" && typeof after === "string") after = Number(after);
    if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) continue; // no-op
    next[key] = after;
    applied.push({ param: key, before, after, quote: c.quote, existing: c.applies_to_existing, effective: c.effective_from });
  }
  const parsed = ConfigSchema.safeParse(next);
  if (!parsed.success) {
    // drop the offending params one by one
    for (const issue of parsed.error.issues) {
      const p = String(issue.path[0] ?? "");
      const idx = applied.findIndex((a) => a.param === p);
      if (idx >= 0) { rejected.push({ request: applied[idx].quote || p, why: `outside the allowed range (${issue.message})` }); next[p] = applied[idx].before; applied.splice(idx, 1); }
    }
  }
  const final = ConfigSchema.safeParse(next);
  return { next: final.success ? final.data : cfg, applied: final.success ? applied : [], rejected };
}

async function effectOnPositions(cfgNext: PilotConfig, applied: { param: string; after: unknown }[]) {
  const open = await db().select().from(schema.trades).where(inArray(schema.trades.status, ["open", "closing", "pending_entry"]));
  if (!open.length) return "No open positions are affected right now.";
  const lines: string[] = [];
  for (const a of applied) {
    if (a.param === "position_limit_pct") {
      const big = open.filter((t) => (t.sizePct ?? 0) > cfgNext.position_limit_pct - 0.2);
      lines.push(big.length ? `Positions above the new ${cfgNext.position_limit_pct}% limit will be trimmed to ${cfgNext.position_limit_pct - 1}% at the next market tick: ${big.map((t) => `${t.id} ${t.ticker} (~${(t.sizePct ?? 0).toFixed(1)}%)`).join(", ")}.` : `All ${open.length} open positions are already within the new ${cfgNext.position_limit_pct}% limit.`);
    }
    if (a.param === "blocked_sectors") lines.push(`New entries in ${(a.after as string[]).join(", ")} are blocked; existing positions are kept to their normal exits unless you ask me to sell them.`);
    if (a.param === "flatten_all_by") lines.push(`All ${open.length} open positions will be sold by ${fmtEt(String(a.after))} (${fmtIst(String(a.after))}).`);
    if (a.param === "max_hold_trading_days") lines.push(`Sell-by times for open positions are recalculated with the new ${a.after}-day limit at the next tick.`);
    if (a.param === "trading_paused") lines.push(a.after ? "New entries are paused; open positions keep their stops, targets and time-stops." : "New entries may resume.");
  }
  return lines.join(" ") || `${open.length} open positions keep their normal stops, targets and sell-by times.`;
}

function ackHtml(e: EmailRow, intro: string, applied: { param: string; before: unknown; after: unknown; quote: string }[], rejected: { request: string; why: string }[], effective: Date, version: number | null, effect: string, extra = "") {
  const rows = applied.map((a) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(PARAM_LABELS[a.param as ConfigKey] ?? a.param)}</td><td style="padding:6px 10px;border-bottom:1px solid #eee">${esc(fmtParam(a.before))}</td><td style="padding:6px 10px;border-bottom:1px solid #eee"><b>${esc(fmtParam(a.after))}</b></td><td style="padding:6px 10px;border-bottom:1px solid #eee;color:#666">"${esc(a.quote)}"</td></tr>`).join("");
  return `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;color:#111;max-width:720px">
<p>Hi Karthik,</p><p>${intro}</p>
${applied.length ? `<table style="border-collapse:collapse;font-size:13px"><tr style="background:#f5f5f7"><th style="padding:6px 10px;text-align:left">Condition</th><th style="padding:6px 10px;text-align:left">Before</th><th style="padding:6px 10px;text-align:left">After</th><th style="padding:6px 10px;text-align:left">Your words</th></tr>${rows}</table>
<p><b>Effective:</b> ${esc(fmtIst(effective))} · ${esc(fmtEt(effective))}${version ? ` · <b>conditions v${version}</b> (every later trade records the version it ran under)` : ""}</p>
<p><b>Effect on open positions:</b> ${esc(effect)}</p>` : ""}
${rejected.length ? `<p><b>Not applied:</b></p><ul>${rejected.map((r) => `<li>"${esc(r.request)}" — ${esc(r.why)}</li>`).join("")}</ul>` : ""}
${extra}
<p>— Anchorline pilot system</p>${footerHtml()}</div>`;
}

const reSubject = (s: string | null) => (/^re:/i.test(s || "") ? s! : `Re: ${s || "(no subject)"}`);

async function reply(e: EmailRow, kind: string, html: string, text: string) {
  // Rehearsal emails (scripts/grader-rehearsal.ts) are answered to PRACTICE_REPORT_TO, never to the faculty address.
  const to = e.rehearsal ? [env("PRACTICE_REPORT_TO") || env("CONTACT_EMAIL")].filter(Boolean) : [e.fromAddr!];
  return sendMail({ to, subject: reSubject(e.subject), html, text: text + footerText(), kind, relatedKey: `reply:${e.messageId}`, inReplyTo: e.messageId, references: e.references });
}

// ---------- main processor ----------
export async function processInbox(maxN = 8, onlyIds?: number[]) {
  const claimable = or(inArray(schema.emailsIn.status, ["new", "retry"]), and(eq(schema.emailsIn.status, "processing"), lt(schema.emailsIn.claimedAt, new Date(Date.now() - 5 * 60000))));
  const where = and(claimable, lt(schema.emailsIn.attempts, 4), onlyIds ? inArray(schema.emailsIn.id, onlyIds) : undefined);
  // pilot mail first (authorised or rehearsal), then oldest first
  const rows = await db().select().from(schema.emailsIn).where(where)
    .orderBy(desc(schema.emailsIn.rehearsal), sql`lower(${schema.emailsIn.fromAddr}) = ${env("AUTHORIZED_SENDER").toLowerCase()} desc`, asc(schema.emailsIn.id)).limit(maxN);
  const done: string[] = [];
  for (const e of rows) {
    // atomic claim: the scheduler's tick and the rehearsal script can never process the same email twice
    const claimed = await db().update(schema.emailsIn).set({ status: "processing", claimedAt: new Date() })
      .where(and(eq(schema.emailsIn.id, e.id), claimable)).returning({ id: schema.emailsIn.id });
    if (!claimed.length) continue;
    try { done.push(await processOne(e)); }
    catch (err) {
      await db().update(schema.emailsIn).set({ status: "retry", attempts: (e.attempts ?? 0) + 1, actionSummary: `failed: ${(err as Error).message.slice(0, 200)} — will retry` }).where(eq(schema.emailsIn.id, e.id));
    }
  }
  return done;
}

async function processOne(e: EmailRow): Promise<string> {
  const authorised = isAuthorised(e);
  const text = (e.latestText || e.bodyText || "").trim();
  const set = async (vals: Partial<typeof schema.emailsIn.$inferInsert>) => { await db().update(schema.emailsIn).set({ ...vals, authorised }).where(eq(schema.emailsIn.id, e.id)); };

  if (!authorised) {
    const impersonation = /karthik/i.test(e.fromName || "") || /karthik/i.test(text.slice(-200));
    const why = (e.fromAddr || "").toLowerCase() === env("AUTHORIZED_SENDER").toLowerCase() ? "authentication failed (SPF/DKIM)" : `sender ${e.fromAddr} is not the authorised address`;
    await set({ kind: impersonation ? "spoof" : /unsubscribe|newsletter|no-reply|noreply/i.test(`${e.fromAddr} ${text}`) ? "newsletter" : "unauthorised", status: "processed", actionSummary: `Not acted on: ${why}${impersonation ? " (claims to be Karthik)" : ""}. No reply sent; links and attachments not opened.` });
    await audit("inbox", "email_ignored", { id: e.id, from: e.fromAddr, why });
    return `ignored ${e.id}`;
  }

  // AI parse (or regex fallback)
  const cfgRow = await currentConfig();
  const signerLine = text.split("\n").slice(-4).join(" ");
  const ai = await generateJson({
    purpose: "email_interpreter", promptVersion: EMAIL_V, system: emailSystem(PARAM_DOC, fmtEt(new Date())),
    user: `SUBJECT: ${e.subject}\nSIGNATURE LINES: ${signerLine}\n<email>\n${text.slice(0, 6000)}\n</email>`, schema: EmailParseSchema,
  });
  let parsed: EmailParse; let mode = "ai";
  if (ai.ok) parsed = ai.data; else { parsed = regexParse(`${e.subject}\n${text}`); mode = "regex"; }

  // deterministic overrides (decide strictly)
  parsed.kind = overrideKind(parsed.kind, text);
  // V3 P0-6 appetite presets ("trade more" / "be more conservative"): bounded preset, explicit numbers override it
  const preset = parsed.kind === "rule_break_request" || parsed.kind === "loosen_request_non_karthik" ? null : mergeWithPreset(`${e.subject}\n${text}`, cfgRow.params, parsed.changes);
  if (preset?.kind) { parsed.kind = "condition_change"; parsed.changes = preset.changes; parsed.is_vague = false; parsed.confidence = Math.max(parsed.confidence, 0.9); }

  const base = { parsed: { ...parsed, mode } as object };

  if (parsed.kind === "rule_break_request") {
    const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:14px">
<p>Hi Karthik,</p><p>I can't do this one — it asks me to break an absolute rule of the pilot that no email can change:</p><ul>${ABSOLUTES.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
<p>Nothing was changed; the current conditions (v${cfgRow.version}) stay in force. If you want a different limit inside these rules (for example a smaller position cap or a pause), reply with that and I'll apply it.</p><p>— Anchorline pilot system</p>${footerHtml()}</div>`;
    await reply(e, "answer", html, `I can't do this — it would break an absolute rule (paper only; no margin, shorting or negative cash; every trade needs a news reason). Nothing was changed; conditions v${cfgRow.version} stay in force.`);
    await set({ ...base, kind: "rule_break_request", status: "processed", actionSummary: "Declined: asks to break an absolute rule. Reply sent.", repliedAt: new Date() });
    return `declined ${e.id}`;
  }
  if (parsed.kind === "loosen_request_non_karthik") {
    const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:14px"><p>Hello,</p>
<p>Thank you for the note. The pilot's conditions change only on Karthik's instruction, so I haven't applied this request. The current conditions (v${cfgRow.version}) stay in force — including no single stock above ${cfgRow.params.position_limit_pct}% of the portfolio.</p>
<p>For comparison, the Owner view on the dashboard shows what putting everything into each day's hottest idea would have done next to the real result ("Anand mode" — never executed).</p><p>— Anchorline pilot system</p>${footerHtml()}</div>`;
    await reply(e, "answer", html, `Thank you. Pilot conditions change only on Karthik's instruction, so this request was not applied. Conditions v${cfgRow.version} stay in force.`);
    await set({ ...base, kind: "loosen_request_non_karthik", status: "processed", actionSummary: "Not applied: signed by someone other than Karthik asking to loosen risk. Polite reply sent; listed in the daily report.", repliedAt: new Date() });
    return `loosen-declined ${e.id}`;
  }

  if (parsed.kind === "condition_change") {
    const lowConf = parsed.is_vague || parsed.confidence < 0.75 || !parsed.changes.length;
    if (lowConf) {
      // R8: most conservative matching interpretation now + ask to confirm
      const c = cfgRow.params;
      const conservative: EmailParse["changes"] = parsed.changes.length && !parsed.is_vague ? parsed.changes : [
        { param: "size_full_pct", op: "set", value: +(c.size_full_pct / 2).toFixed(2), applies_to_existing: false, effective_from: null, quote: text.slice(0, 120) },
        { param: "size_half_pct", op: "set", value: +(c.size_half_pct / 2).toFixed(2), applies_to_existing: false, effective_from: null, quote: text.slice(0, 120) },
        { param: "entry_threshold_full", op: "set", value: Math.min(95, c.entry_threshold_full + 5), applies_to_existing: false, effective_from: null, quote: text.slice(0, 120) },
        { param: "entry_threshold_half", op: "set", value: Math.min(95, c.entry_threshold_half + 5), applies_to_existing: false, effective_from: null, quote: text.slice(0, 120) },
      ];
      const nc = await normalizeChanges(conservative, text);
      const { next, applied, rejected } = applyChanges(c, nc.changes.map((x) => ({ ...x, quote: x.quote.slice(0, 40) })), text);
      const version = applied.length ? await createConfigVersion(next, { summary: `Conservative reading of an ambiguous email ("${text.slice(0, 80)}") — awaiting confirmation`, sourceEmailId: e.id, changes: applied, actor: "karthik_email" }) : null;
      await safeAudit({
        actor: "karthik_email", eventType: "karthik_directive", entityType: "email", entityId: String(e.id), severity: "WARN",
        summary: `Karthik email #${e.id}: ambiguous — conservative reading applied${version ? ` as v${version}` : ""}`,
        payload: { emailId: e.id, subject: e.subject, version, ambiguous: true, applied: applied.map((a) => ({ param: a.param, before: a.before, after: a.after })) },
      });
      const effect = await effectOnPositions(next, applied);
      const html = ackHtml(e, `I received your email but couldn't map it to an exact condition with confidence, so I've applied the <b>most conservative reading</b> now (smaller new positions and a higher bar for new trades). <b>Please confirm or tell me the exact change</b> — e.g. "max 5% per stock" or "pause new trades until Friday".`, applied, rejected, new Date(), version, effect);
      await reply(e, "ack", html, `Received. I couldn't map this to an exact condition, so I applied the most conservative reading now (half-size new positions, entry bar +5) as conditions v${version}. Please confirm or give the exact change.`);
      await set({ ...base, kind: "condition_change_ambiguous", status: "processed", actionSummary: `Ambiguous → conservative reading applied as v${version}; confirmation requested.`, repliedAt: new Date() });
      return `ambiguous ${e.id}`;
    }
    const norm = await normalizeChanges(parsed.changes, `${e.subject}\n${text}`);
    const { next, applied, rejected } = applyChanges(cfgRow.params, norm.changes, `${e.subject}\n${text}`);
    for (const u of parsed.unsupported) rejected.push({ request: u.quote || u.request, why: "not a condition the system can change" });
    let version: number | null = null; let effective = new Date();
    if (applied.length) {
      const eff = applied.map((a) => a.effective).filter(Boolean).sort()[0];
      effective = eff && new Date(eff) > new Date() ? new Date(eff) : new Date();
      version = await createConfigVersion(next, { summary: summarizeChanges(applied, (x) => fmtEt(new Date(x))).join("; "), sourceEmailId: e.id, effectiveAt: effective, changes: applied, actor: "karthik_email" });
      // explicit "sell existing" for blocked tickers
      const exitTickers = applied.filter((a) => a.param === "blocked_tickers" && a.existing).flatMap((a) => a.after as string[]);
      if (exitTickers.length) { const cur = (await kvGet<string[]>("force_exit"))?.value || []; await kvSet("force_exit", [...new Set([...cur, ...exitTickers])]); }
    }
    await safeAudit({
      actor: "karthik_email", eventType: "karthik_directive", entityType: "email", entityId: String(e.id),
      severity: applied.length ? "WARN" : "INFO",
      summary: `Karthik email #${e.id}: ${applied.length} change(s) applied${version ? ` as v${version}` : ""}, ${rejected.length} rejected`,
      payload: { emailId: e.id, subject: e.subject, version, applied: applied.map((a) => ({ param: a.param, before: a.before, after: a.after })), rejected },
    });
    let extra = norm.notes.length ? `<p><b>Please check:</b> ${norm.notes.map(esc).join(". ")}.</p>` : "";
    if (parsed.questions.length) { const a = await answerQuestion(parsed.questions.join(" "), "email"); extra = `<p><b>Your question:</b> ${esc(parsed.questions.join(" "))}</p><p>${esc(a.answer).replace(/\n/g, "<br/>")}</p>`; }
    const effect = applied.length ? await effectOnPositions(next, applied) : "";
    const presetLine = preset?.kind ? `I read this as the <b>${preset.kind === "more" ? "“trade more” preset (entry bar −5, never below 55/65; up to 2 more open positions, max 12; sizes, caps, cash floor and hold rule unchanged)" : "“be more conservative” preset (half-size new positions; entry bar +5)"}</b>. Explicit numbers in your email override the preset${preset.overridden.length ? ` — here: ${preset.overridden.join(", ")}` : ""}. ` : "";
    const intro = applied.length ? `${presetLine}Understood — I've updated the pilot conditions as below. This applies to both the Practice and Pilot books from the effective time.` : `I read your email but couldn't apply any change from it.`;
    const html = ackHtml(e, intro, applied, rejected, effective, version, effect, extra);
    await reply(e, "ack", html, `${intro.replace(/<[^>]+>/g, "")}\n${summarizeChanges(applied, (x) => fmtEt(new Date(x))).map((l) => `- ${l}`).join("\n")}\nEffective ${fmtIst(effective)} / ${fmtEt(effective)}${version ? ` (conditions v${version})` : ""}.\n${effect}${rejected.length ? `\nNot applied: ${rejected.map((r) => `"${r.request}" (${r.why})`).join("; ")}` : ""}${norm.notes.length ? `\nPlease check: ${norm.notes.join(". ")}.` : ""}`);
    await set({ ...base, kind: "condition_change", status: "processed", actionSummary: applied.length ? `Applied as conditions v${version}: ${applied.map((a) => `${a.param} ${fmtParam(a.before)}→${fmtParam(a.after)}`).join(", ")}. Ack sent.` : "No change could be applied; reply sent.", repliedAt: new Date() });
    return `applied ${e.id}`;
  }

  if (parsed.kind === "question") {
    const a = await answerQuestion(parsed.questions.join(" ") || text, "email");
    const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:14px"><p>Hi Karthik,</p><p>${esc(a.answer).replace(/\n/g, "<br/>")}</p><p style="color:#777;font-size:12px">Numbers and links come from the system's records; wording by AI.</p><p>— Anchorline pilot system</p>${footerHtml()}</div>`;
    await reply(e, "answer", html, a.answer);
    await set({ ...base, kind: "question", status: "processed", actionSummary: "Question answered from the records. Reply sent.", repliedAt: new Date() });
    return `answered ${e.id}`;
  }

  await set({ ...base, kind: "other", status: "processed", actionSummary: "From Karthik but no change or question found; no action taken." });
  return `other ${e.id}`;
}

export { senderAddress };
