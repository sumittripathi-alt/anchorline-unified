// V3 P0-6 appetite presets. Vague appetite emails from the authorised sender map to bounded presets; explicit numbers
// in the same email override the preset for that condition. Plain code decides; the AI only reads explicit changes.
import type { PilotConfig as Config } from "../config/schema";
import type { EmailParse } from "../ai/prompts";

type Change = EmailParse["changes"][number];
export const MORE_RE = /\b(trade more|trading more|more trades|be more aggressive|more aggressive|increase (?:the )?activity|loosen up)\b/i;
export const LESS_RE = /\b(be more (?:conservative|careful|selective)|more (?:conservative|careful|selective)|trade less|trading less|fewer trades|tighten(?: up)?)\b/i;
/** Parameters a preset may touch; an explicit number for one of these in the same email wins. */
export const PRESET_PARAMS = ["entry_threshold_half", "entry_threshold_full", "max_open_positions", "size_full_pct", "size_half_pct"] as const;

/** The sentence containing the match is a question ("why don't we trade more?") → not an instruction. */
function inQuestion(text: string, re: RegExp) {
  const m = re.exec(text);
  if (!m) return false;
  const rest = text.slice(m.index);
  const end = rest.search(/[.!?\n]/);
  return end >= 0 && rest[end] === "?";
}

export function appetiteOf(text: string): "more" | "less" | null {
  const more = MORE_RE.test(text) && !inQuestion(text, MORE_RE);
  const less = LESS_RE.test(text) && !inQuestion(text, LESS_RE);
  if (more && less) return null; // contradictory → leave it to the normal (conservative) path
  return more ? "more" : less ? "less" : null;
}

export function presetChanges(kind: "more" | "less", c: Config, quote: string): Change[] {
  const ch = (param: string, value: number): Change => ({ param, op: "set", value, applies_to_existing: false, effective_from: null, quote });
  if (kind === "more") return [
    ch("entry_threshold_half", Math.max(55, c.entry_threshold_half - 5)),
    ch("entry_threshold_full", Math.max(65, c.entry_threshold_full - 5)),
    ch("max_open_positions", Math.min(12, c.max_open_positions + 2)),
  ];
  // the existing conservative preset: half-size new positions, entry bar +5
  return [
    ch("size_full_pct", +(c.size_full_pct / 2).toFixed(2)),
    ch("size_half_pct", +(c.size_half_pct / 2).toFixed(2)),
    ch("entry_threshold_full", Math.min(95, c.entry_threshold_full + 5)),
    ch("entry_threshold_half", Math.min(95, c.entry_threshold_half + 5)),
  ];
}

/** An explicit change carries a number in its quote, or is not a preset parameter at all (pause, sector, cap…). */
const isExplicit = (x: Change) => !(PRESET_PARAMS as readonly string[]).includes(x.param) || /\d/.test(x.quote || "");

/** Preset for the appetite, then explicit changes from the same email override it parameter by parameter. */
export function mergeWithPreset(text: string, c: Config, parsed: Change[]): { kind: "more" | "less" | null; changes: Change[]; overridden: string[] } {
  const kind = appetiteOf(text);
  if (!kind) return { kind, changes: parsed, overridden: [] };
  const m = (kind === "more" ? MORE_RE : LESS_RE).exec(text);
  const explicit = parsed.filter(isExplicit);
  const preset = presetChanges(kind, c, m?.[0] ?? text.slice(0, 40));
  const overridden = preset.filter((p) => explicit.some((x) => x.param === p.param)).map((p) => p.param);
  return { kind, changes: [...preset.filter((p) => !overridden.includes(p.param)), ...explicit], overridden };
}
