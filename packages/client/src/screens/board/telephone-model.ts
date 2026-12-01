/**
 * The telephone (rules edition 3, docs/MAYORALTY.md §2.8 and §5.2): what its sheet says, read from the view.
 *
 * Three calls, each a Docket line of the engine's (`politics/dark`): Ask for H. (a fire on a rival's lot), the Mission
 * (stir a rival's ward) and the Chief (the police). The sheet is pre-filled from where it was opened (a rival's lot, a
 * ward, the Scandal page, an Investigation, the Harbourmaster's page). Every figure on it is a rule term: the cost, the
 * effect, and the fixed chance it comes out (the engine's DARK_EXPOSURE, printed like the strikebreakers' 50%). Nothing
 * here is computed about the caller's own prospects, and the exposure roll itself is never in the view.
 *
 * THE CLIENT NEVER COMPUTES A RULE: an unavailable call keeps the engine's reason (its Docket line's, or darkProblem's
 * when the Docket has no line for that target).
 */
import { BOARD, WARDS, mayoralty, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { darkProblem, exposuresOf, wardCharterHolder } from "@lien/engine/src/modules/politics";
import { ARSON_GAOL_TURNS, DARK_COST, DARK_EXPOSURE, DARK_SCANDAL, STIR_STRIKE_BP } from "@lien/engine/src/modules/politics/constants";
import { florins } from "../../game/money";
import type { SeatView } from "../../source/types";

export type DarkTool = "strike" | "arson" | "police";
export const TOOLS: readonly DarkTool[] = ["arson", "strike", "police"];

/** Where the sheet was opened from, and what it is about. */
export interface PhoneArg {
  tool?: DarkTool;
  /** A lot (a rival's street card): H. is pre-selected on it, and the Mission on its ward. */
  square?: number | null;
  /** A ward (1-based): the Mission is pre-selected on it. */
  ward?: number | null;
  opener?: HTMLElement | null;
}

export interface PhoneTarget {
  value: number;
  label: string;
  available: boolean;
}

export interface PhoneCall {
  tool: DarkTool;
  /** "Ask for H." */
  ask: string;
  /** "PH-0013" */
  number: string;
  cost: number;
  /** The lot (arson), the ward (strike) or null (police). */
  target: number | null;
  /** The other lots or wards the engine offers this call on (the sheet's picker). */
  targets: PhoneTarget[];
  /** Its term sentences. */
  terms: string[];
  /** "Chance it comes out: 35%." (the fixed rule chance) */
  chance: string;
  /** "If it comes out: …" */
  consequence: string;
  /** The Docket line it sends; null when the engine offers none for this target. */
  line: DocketItem | null;
  /** Why it cannot be made now (the engine's words), or null. */
  reason: string | null;
}

export interface PhoneSheet {
  selected: DarkTool;
  calls: PhoneCall[];
}

export const PHONE: Record<DarkTool, { ask: string; number: string; short: string }> = {
  arson: { ask: "Ask for H.", number: "PH-0013", short: "H." },
  strike: { ask: "Ask for the Mission", number: "Docks 44", short: "the Mission" },
  police: { ask: "Ask for the Chief", number: "Central 1", short: "the Chief" },
};

const fl = (c: number) => florins(c);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const nice = (s: string) => s.replace(/'/g, "’");
export const quarterName = (n: number) => `Q${((n - 1) % 4) + 1} · Year ${Math.floor((n - 1) / 4) + 1}`;
const LEVEL = ["Lot", "Terrace", "Tenement", "Block", "Tower"];
const stateOf = (v: SeatView) => v.state as unknown as GameState;

export const sqName = (sq: number) => nice(BOARD[sq]?.name ?? `square ${sq}`);
export const wardName = (w: number) => nice(WARDS[w - 1]?.name ?? `ward ${w}`);
export const wardOf = (sq: number | null | undefined): number | null => {
  if (sq === null || sq === undefined) return null;
  const b = BOARD[sq] as { kind?: string; ward?: number } | undefined;
  return b?.kind === "street" && typeof b.ward === "number" ? b.ward : null;
};

/** An engine reason, as a sentence. */
export function sentence(s: string | null | undefined): string {
  const t = nice(String(s ?? "").trim());
  if (!t) return "";
  const c = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : c + ".";
}

/** The edition has the telephone, and the seat's Docket lists it. */
export function hasTelephone(v: SeatView | null): boolean {
  if (!v || !v.seat) return false;
  const st = stateOf(v);
  return mayoralty(st.config) && v.docket.some((d) => d.action.type === "politics/dark");
}

type DarkAction = { type: "politics/dark"; seat: SeatId; tool: DarkTool; target: number | null };
const darkLines = (v: SeatView, tool: DarkTool) => v.docket.filter((d) => d.action.type === "politics/dark" && (d.action as unknown as DarkAction).tool === tool);
const targetOf = (d: DocketItem) => (d.action as unknown as DarkAction).target;

function seatName(st: GameState, id: string | null | undefined, me: string | null): string {
  if (!id) return "nobody";
  if (id === me) return "you";
  return nice(st.seats.find((s) => s.id === id)?.name ?? id);
}

function targetLabel(st: GameState, tool: DarkTool, t: number, me: string | null): string {
  if (tool === "strike") return wardName(t);
  const lot = st.lots[t];
  return `${sqName(t)} (${seatName(st, lot?.owner ?? null, me)} · ${LEVEL[lot?.level ?? 0] ?? "Lot"})`;
}

function terms(st: GameState, tool: DarkTool, target: number | null, me: string | null): string[] {
  if (tool === "arson") {
    const lot = target === null ? null : st.lots[target];
    const where = target === null ? "a rival’s lot" : sqName(target);
    const owner = seatName(st, lot?.owner ?? null, me);
    return [`Burn one level off ${where}, at ${target === null ? "its owner’s" : `${owner}’s`} close of business, or at the quarter’s close.`, `Insurance pays the owner if his policy was in force before this quarter.`];
  }
  if (tool === "strike") return [`Stir the tenants of ${target === null ? "a rival’s ward" : wardName(target)}: +${STIR_STRIKE_BP / 100} points on its strike chance at this close.`];
  return ["Break-ins on your lots halved this quarter.", "The first Investigation vote against you this quarter fails."];
}

function consequence(tool: DarkTool): string {
  const then = tool === "arson" ? `; if its second vote upholds it, the Gaol for ${ARSON_GAOL_TURNS} turns` : tool === "police" ? " the Chief cannot stop" : "";
  return `If it comes out: the Gazette names you at this quarter’s close, your scandal rises (+${DARK_SCANDAL[tool]}) and the Council opens an Investigation${then}.`;
}

/** The context's target for a call: the lot for H., its ward (or the ward) for the Mission. */
function contextTarget(tool: DarkTool, arg: PhoneArg): number | null {
  if (tool === "arson") return typeof arg.square === "number" ? arg.square : null;
  if (tool === "strike") return typeof arg.ward === "number" ? arg.ward : wardOf(arg.square);
  return null;
}

/** One call on the sheet, for `target` (or the context's, or the first the engine offers). */
export function phoneCall(v: SeatView, tool: DarkTool, arg: PhoneArg, pick?: number | null): PhoneCall {
  const st = stateOf(v);
  const me = v.seat;
  const lines = darkLines(v, tool);
  const avail = lines.filter((d) => d.available !== false);
  let target: number | null = null;
  if (tool !== "police") {
    const want = pick !== undefined && pick !== null ? pick : contextTarget(tool, arg);
    target = want ?? (avail[0] ? targetOf(avail[0]) : lines[0] ? targetOf(lines[0]) : null);
  }
  const line = tool === "police" ? lines[0] ?? null : lines.find((d) => targetOf(d) === target) ?? null;
  let reason: string | null = null;
  if (line) reason = line.available === false ? sentence(line.reason ?? "Not open to you now") : null;
  else if (tool !== "police" && target === null) reason = tool === "arson" ? "No rival has a building standing to burn." : "No ward is under a rival’s Ward Charter.";
  else {
    const p = me ? darkProblem(st, me as SeatId, tool, target) : null;
    reason = sentence(p?.msg ?? "Not open to you now");
  }
  const targets: PhoneTarget[] = tool === "police" ? [] : lines.map((d) => ({ value: targetOf(d)!, label: targetLabel(st, tool, targetOf(d)!, me), available: d.available !== false }));
  if (target !== null && tool !== "police" && !targets.some((t) => t.value === target)) targets.unshift({ value: target, label: targetLabel(st, tool, target, me), available: false });
  return {
    tool,
    ask: PHONE[tool].ask,
    number: PHONE[tool].number,
    cost: line?.cost ?? DARK_COST[tool],
    target,
    targets,
    terms: terms(st, tool, target, me),
    chance: `Chance it comes out: ${pct(DARK_EXPOSURE[tool])}.`,
    consequence: consequence(tool),
    line,
    reason,
  };
}

/** Which call the sheet opens on: the one named, else H. on a rival's built lot, else the Mission on a ward, else the Chief. */
export function preselect(v: SeatView, arg: PhoneArg): DarkTool {
  if (arg.tool) return arg.tool;
  const st = stateOf(v);
  if (typeof arg.square === "number") {
    const lot = st.lots[arg.square];
    if (lot && lot.owner && lot.owner !== v.seat && lot.level > 0) return "arson";
  }
  if (typeof arg.ward === "number" || wardOf(arg.square) !== null) return "strike";
  return "police";
}

/** The whole sheet: the three calls (H., the Mission, the Chief), the context's call selected. */
export function phoneSheet(v: SeatView, arg: PhoneArg, picks: Partial<Record<DarkTool, number | null>> = {}): PhoneSheet {
  return { selected: preselect(v, arg), calls: TOOLS.map((t) => phoneCall(v, t, arg, picks[t])) };
}

/** "Calling about: Crane Street, Foundry Quarter (Mr Brask · Block)" */
export function callingAbout(v: SeatView, c: PhoneCall): string {
  const st = stateOf(v);
  if (c.tool === "arson" && c.target !== null) {
    const lot = st.lots[c.target];
    const w = wardOf(c.target);
    return `${sqName(c.target)}${w ? `, ${wardName(w)}` : ""} (${seatName(st, lot?.owner ?? null, v.seat)} · ${LEVEL[lot?.level ?? 0] ?? "Lot"})`;
  }
  if (c.tool === "strike" && c.target !== null) {
    const holder = wardCharterHolder(st, c.target as never);
    return `${wardName(c.target)}${holder ? ` (Ward Charter: ${seatName(st, holder, v.seat)})` : ""}`;
  }
  return "the police, Central Station";
}

/** The receipt the sheet turns over to after a call: facts only (what was paid, where it is recorded). */
export function receiptLines(v: SeatView, c: PhoneCall): string[] {
  const st = stateOf(v);
  const what = c.tool === "arson" && c.target !== null ? `a fire at ${sqName(c.target)}` : c.tool === "strike" && c.target !== null ? `the tenants of ${wardName(c.target)}` : "this quarter’s protection";
  return [`${c.ask} · ${c.number}: ${what}.`, `Paid ${fl(c.cost)}, on your Day Book only.`, `${quarterName(st.clock.quarter)}, turn ${st.turn.turnNumber}.`];
}

// ------------------------------------------------------------------ "Your calls" (the Harbourmaster's page)

export interface CallRecord {
  tool: DarkTool;
  target: number | null;
  quarter: number;
  cents: number;
}

export interface CallRow {
  when: string;
  who: string;
  what: string;
  cents: number;
  /** The Gazette printed it (a public record), with the quarter; null while it has not. */
  printed: string | null;
}

const WHAT = (c: CallRecord) =>
  c.tool === "arson" ? (c.target !== null ? `A fire at ${sqName(c.target)}` : "A fire") : c.tool === "strike" ? (c.target !== null ? `The tenants of ${wardName(c.target)} stirred` : "Tenants stirred") : "The police chief paid";

/**
 * The seat's own calls: from its own acts in the view (when they are in it), its Post's letters, and the calls this
 * page saw it make (`seen`, from its own politics/darkCall events). Never the exposure roll: a call shows as printed
 * only once the Gazette has printed it (the public record).
 */
export function myCalls(v: SeatView | null, seen: readonly CallRecord[] = []): CallRow[] {
  if (!v || !v.seat) return [];
  const st = stateOf(v);
  if (!mayoralty(st.config)) return [];
  const me = v.seat;
  const out = new Map<string, CallRecord>();
  const add = (c: CallRecord) => out.set(`${c.quarter}|${c.tool}`, c);
  type Act = { tool: DarkTool; seat: string; quarter: number; cents: number; target: number | null };
  const acts = ((st.modules as unknown as { politics?: { race?: { dark?: { acts?: Act[] } } } }).politics?.race?.dark?.acts ?? []) as Act[];
  for (const a of acts) if (a.seat === me) add({ tool: a.tool, target: a.target, quarter: a.quarter, cents: a.cents });
  for (const i of v.post?.items ?? []) {
    const e = i.event as unknown as { type: string; seat?: string; tool?: DarkTool; target?: number | null; cents?: number };
    if (e?.type === "politics/darkCall" && e.seat === me && e.tool) add({ tool: e.tool, target: e.target ?? null, quarter: i.quarter, cents: e.cents ?? DARK_COST[e.tool] });
  }
  for (const c of seen) add(c);
  let printed: { tool: DarkTool; quarter: number; target: number | null }[] = [];
  try {
    printed = exposuresOf(st, me as SeatId) as typeof printed;
  } catch {
    printed = [];
  }
  return [...out.values()]
    .sort((a, b) => b.quarter - a.quarter || TOOLS.indexOf(a.tool) - TOOLS.indexOf(b.tool))
    .map((c) => {
      const p = printed.find((x) => x.tool === c.tool && x.quarter === c.quarter);
      return { when: quarterName(c.quarter), who: PHONE[c.tool].short, what: WHAT(c), cents: c.cents, printed: p ? `Printed by the Gazette at the close of ${quarterName(p.quarter)}` : null };
    });
}
