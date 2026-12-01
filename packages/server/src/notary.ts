/**
 * The Notary desk: the server's side of the typewriter (docs/NOTARY.md §2.3, packages/notary README "Wiring").
 *
 * The model writes paper; the engine moves money. The desk reads a game state through a seat's eyes (the view
 * `{ state, seat }`), never mutates it and never applies an action: a drafted contract enters the game only when the
 * player sends `contracts/propose` from the deal sheet, and the reducer judges it again then.
 *
 * Both front doors use it: the room WebSocket (server.ts, `notary/*` messages from a seated player) and the solo
 * Notary-only HTTP service (notary-http.ts, the Mac app's single-player games). The limits are the same:
 *   - one request in flight per seat (a second is refused with BUSY);
 *   - NOTARY_LIMITS.drafts drafts and NOTARY_LIMITS.reviews reviews per seat per game (each call costs money);
 *   - the player's words are at most NOTARY_LIMITS.textChars characters.
 * A refusal is a plain fact in words, sent back as `notary/refused`.
 *
 * Privacy: the answers go only to the asking seat; token counts (`usage`) never leave the server (the library's
 * message builders drop them); nothing here logs the player's words, the key or the model's output.
 */
import { createNotary, MAX_DEAL_TEXT, notaryDraftedMessage, notaryOpinionMessage, type Notary } from "@lien/notary";
import type { GameState, SeatId } from "@lien/engine";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { NotaryDraftedMsg, NotaryOpinionMsg, NotaryRefusalCode, NotaryRefusedMsg, NotaryStatusMsg } from "./protocol";

/** Per seat per game. Each draft is one or two model calls, each review one. */
export const NOTARY_LIMITS = {
  drafts: 40,
  reviews: 40,
  /** The typewriter's paper: the player's words, at most this many characters (the library's own cap). */
  textChars: MAX_DEAL_TEXT,
  /** A contract sent for review, as JSON, at most this many characters. */
  draftJson: 64 * 1024,
  /** A request id, at most this many characters. */
  requestId: 64,
} as const;

export type NotaryLimits = { drafts: number; reviews: number; textChars: number; draftJson: number; requestId: number };

const SEAT = /^s[0-7]$/;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const thousands = (n: number) => n.toLocaleString("en-GB");

export interface DraftAsk {
  requestId: unknown;
  text: unknown;
  counterparties?: unknown;
}
export interface ReviewAsk {
  requestId: unknown;
  draft: unknown;
  originalText?: unknown;
}

/** Who is asking, about which game. `game` keys the per-game counts (a room code, or a solo game's fingerprint). */
export interface Asker {
  game: string;
  seat: SeatId;
  state: Readonly<GameState>;
}

export class NotaryDesk {
  readonly limits: NotaryLimits;
  private readonly notary: Notary | null;
  private readonly busy = new Set<string>();
  private readonly used = new Map<string, { drafts: number; reviews: number }>();

  /** `notary`: null switches the desk off (every request is refused with OFF); undefined makes the default Notary. */
  constructor(notary?: Notary | null, limits: Partial<NotaryLimits> = {}) {
    this.notary = notary === undefined ? createNotary() : notary;
    this.limits = { ...NOTARY_LIMITS, ...limits };
  }

  /** How many drafts and reviews a seat has had in a game. */
  usage(game: string, seat: SeatId): { drafts: number; reviews: number } {
    return { ...(this.used.get(`${game}|${seat}`) ?? { drafts: 0, reviews: 0 }) };
  }

  /** Whether the desk is open, and the model. Never the key. */
  async status(requestId: string | null = null): Promise<NotaryStatusMsg> {
    if (!this.notary) return { t: "notary/status", requestId, mode: "off", model: "" };
    try {
      const s = await this.notary.status();
      return { t: "notary/status", requestId, mode: s.mode, model: s.model };
    } catch {
      return { t: "notary/status", requestId, mode: "off", model: "" };
    }
  }

  async draft(who: Asker, ask: DraftAsk): Promise<NotaryDraftedMsg | NotaryRefusedMsg> {
    const requestId = this.requestId(ask.requestId);
    const no = (code: NotaryRefusalCode, message: string): NotaryRefusedMsg => ({ t: "notary/refused", requestId, kind: "draft", code, message });
    if (requestId === "") return no("BAD_REQUEST", "The request has no id.");
    if (typeof ask.text !== "string" || !ask.text.trim()) return no("BAD_REQUEST", "There are no words on the typewriter.");
    if (ask.text.length > this.limits.textChars)
      return no("TOO_LONG", `The deal runs to ${thousands(ask.text.length)} characters; the typewriter takes ${thousands(this.limits.textChars)}.`);
    const cps = ask.counterparties === undefined || ask.counterparties === null ? [] : ask.counterparties;
    if (!Array.isArray(cps) || cps.length > 8 || !cps.every((p) => typeof p === "string" && SEAT.test(p))) return no("BAD_REQUEST", "The counterparties are not seats at this table.");
    const gate = this.gate(who, "drafts", no);
    if (gate) return gate;
    const key = `${who.game}|${who.seat}`;
    this.busy.add(key);
    try {
      if (!this.notary) return no("OFF", "The Notary is not set up on this server.");
      const r = await this.notary.draft({ text: ask.text, proposer: who.seat, parties: [...new Set(cps as SeatId[])], view: { state: who.state as GameState, seat: who.seat } });
      // a request the checks turned away, or no key, cost nothing: it does not count
      if (r.calls > 0) this.count(key, "drafts");
      const { type, ...m } = notaryDraftedMessage(requestId, r);
      return { t: type, ...m };
    } catch {
      return no("BAD_REQUEST", "The Notary could not read this game.");
    } finally {
      this.busy.delete(key);
    }
  }

  async review(who: Asker, ask: ReviewAsk): Promise<NotaryOpinionMsg | NotaryRefusedMsg> {
    const requestId = this.requestId(ask.requestId);
    const no = (code: NotaryRefusalCode, message: string): NotaryRefusedMsg => ({ t: "notary/refused", requestId, kind: "review", code, message });
    if (requestId === "") return no("BAD_REQUEST", "The request has no id.");
    if (!ask.draft || typeof ask.draft !== "object") return no("BAD_REQUEST", "There is no contract to read over.");
    let size = 0;
    try {
      size = JSON.stringify(ask.draft).length;
    } catch {
      return no("BAD_REQUEST", "The contract could not be read.");
    }
    if (size > this.limits.draftJson) return no("TOO_LONG", "The contract is too long to read over.");
    const original = typeof ask.originalText === "string" ? ask.originalText : null;
    if (original !== null && original.length > this.limits.textChars)
      return no("TOO_LONG", `The words run to ${thousands(original.length)} characters; the typewriter takes ${thousands(this.limits.textChars)}.`);
    const gate = this.gate(who, "reviews", no);
    if (gate) return gate;
    const key = `${who.game}|${who.seat}`;
    this.busy.add(key);
    try {
      if (!this.notary) return no("OFF", "The Notary is not set up on this server.");
      const r = await this.notary.counsel(ask.draft as ContractDraft, { state: who.state as GameState, seat: who.seat }, { originalText: original });
      if (r.status === "opinion" || r.status === "failed") this.count(key, "reviews");
      const { type, ...m } = notaryOpinionMessage(requestId, r);
      return { t: type, ...m, findings: m.findings.map((f) => ({ clause: f.clause, code: f.code, text: f.text })) };
    } catch {
      return no("BAD_REQUEST", "The Notary could not read this game.");
    } finally {
      this.busy.delete(key);
    }
  }

  private requestId(v: unknown): string {
    return typeof v === "string" && v.length > 0 && v.length <= this.limits.requestId ? v : "";
  }

  /** The in-flight and per-game checks, before any call. */
  private gate<M>(who: Asker, kind: "drafts" | "reviews", no: (code: NotaryRefusalCode, message: string) => M): M | null {
    const key = `${who.game}|${who.seat}`;
    if (this.busy.has(key)) return no("BUSY", "The Notary is still working on your last request.");
    const used = this.used.get(key)?.[kind] ?? 0;
    const cap = kind === "drafts" ? this.limits.drafts : this.limits.reviews;
    if (used >= cap)
      return no(
        "LIMIT",
        kind === "drafts"
          ? `The Notary has drafted ${plural(cap, "deal", "deals")} for you this game; that is the limit.`
          : `The Notary has read over ${plural(cap, "deal", "deals")} for you this game; that is the limit.`,
      );
    return null;
  }

  private count(key: string, kind: "drafts" | "reviews"): void {
    const u = this.used.get(key) ?? { drafts: 0, reviews: 0 };
    u[kind] += 1;
    this.used.set(key, u);
  }
}
