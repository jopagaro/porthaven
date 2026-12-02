/**
 * The typewriter's line to the Notary: which way a deal sheet's words travel (docs/NOTARY.md §2).
 *
 *   - A seat at a LAN room: the room's WebSocket (`notary/draft`, `notary/review`); the room server holds the key and
 *     answers this seat alone.
 *   - A solo game in the Mac app: the bundled sidecar in Notary-only mode, on 127.0.0.1 behind a per-start token
 *     (`invoke("notary_start")`, then fetch). The request carries the game as this seat sees it.
 *   - A solo game in a plain browser: no Notary. The strip says so, and the rest of the sheet works as before.
 *
 * The answers are the server's own messages (protocol.ts). Nothing here applies an action: a draft becomes an offer
 * only when the player presses Send by tube on the sheet.
 *
 * For off-screen checks a page may put its own Notary at `window.__LL_NOTARY__` (same shape as NotaryClient).
 */
import type { SeatId } from "@lien/engine";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { NotaryDraftedMsg, NotaryOpinionMsg, NotaryRefusedMsg, NotaryReply, NotaryRequest } from "@lien/server/browser";
import { canHost, notaryStart, type NotaryEndpoint } from "../../source/machost";
import type { GameSource, SeatView } from "../../source/types";

/** The typewriter's paper, in characters (the server's cap). */
export const NOTARY_TEXT_MAX = 1200;
export const NOT_SET_UP = "The Notary is not set up on this machine.";
export const NO_ANSWER = "The Notary did not answer.";

/** No Notary to ask (a browser solo game, an older room server, no answer): a fact in words. */
export interface NotaryOff {
  t: "notary/off";
  message: string;
}
export type DraftAnswer = NotaryDraftedMsg | NotaryRefusedMsg | NotaryOff;
export type ReviewAnswer = NotaryOpinionMsg | NotaryRefusedMsg | NotaryOff;

export interface NotaryClient {
  /** "room": the room's server; "solo": this Mac's sidecar; "off": none here. */
  readonly kind: "room" | "solo" | "off";
  /** Where a "not configured" answer says the missing key is. */
  readonly where: string;
  draft(text: string, counterparties: SeatId[]): Promise<DraftAnswer>;
  review(draft: ContractDraft, originalText: string | null): Promise<ReviewAnswer>;
  /**
   * Whether the Notary is ready here: a key that OpenAI accepts. The sheet offers the typewriter only
   * when this is true; with no key, or a refused one, the deal sheet is as it was without it.
   */
  ready(): Promise<boolean>;
}

let rid = 0;
const requestId = () => `tw${Date.now().toString(36)}${(++rid).toString(36)}`;

type RoomLike = GameSource & { notary(req: NotaryRequest, timeoutMs?: number): Promise<NotaryReply | null> };

function roomClient(src: RoomLike): NotaryClient {
  const ask = async <T extends NotaryReply>(req: NotaryRequest, ok: (m: NotaryReply) => m is T): Promise<T | NotaryRefusedMsg | NotaryOff> => {
    const m = await src.notary(req);
    if (!m) return { t: "notary/off", message: NO_ANSWER };
    if (m.t === "notary/refused" || ok(m)) return m as T | NotaryRefusedMsg;
    return { t: "notary/off", message: NO_ANSWER };
  };
  return {
    kind: "room",
    where: "The Notary is not set up on the room's server.",
    draft: (text, counterparties) => ask({ t: "notary/draft", requestId: requestId(), text, counterparties }, (m): m is NotaryDraftedMsg => m.t === "notary/drafted"),
    review: (draft, originalText) => ask({ t: "notary/review", requestId: requestId(), draft, originalText }, (m): m is NotaryOpinionMsg => m.t === "notary/opinion"),
    ready: async () => {
      const m = await src.notary({ t: "notary/status", requestId: requestId() }, 15_000).catch(() => null);
      return !!m && m.t === "notary/status" && m.mode !== "off";
    },
  };
}

function soloClient(view: () => SeatView | null): NotaryClient {
  let endpoint: Promise<NotaryEndpoint> | null = null;
  async function post<T>(path: string, body: Record<string, unknown>): Promise<T | NotaryOff> {
    const v = view();
    if (!v || !v.seat) return { t: "notary/off", message: NO_ANSWER };
    // twice at most: a sidecar that died since the last request is started again
    for (let attempt = 0; attempt < 2; attempt++) {
      let ep: NotaryEndpoint;
      try {
        ep = await (endpoint ??= notaryStart());
      } catch {
        endpoint = null;
        return { t: "notary/off", message: NOT_SET_UP };
      }
      try {
        const r = await fetch(`http://127.0.0.1:${ep.port}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${ep.token}` },
          body: JSON.stringify({ ...body, state: v.state, seat: v.seat }),
        });
        const m = (await r.json()) as { t?: unknown };
        if (m && typeof m.t === "string" && m.t.startsWith("notary/")) return m as T;
        if (r.status === 401) endpoint = null;
      } catch {
        endpoint = null;
      }
    }
    return { t: "notary/off", message: NO_ANSWER };
  }
  // the sidecar caches its own key check; this keeps the sheet from asking on every opening
  let ready: { on: boolean; at: number } | null = null;
  async function readyNow(): Promise<boolean> {
    if (ready && Date.now() - ready.at < 60_000) return ready.on;
    let on = false;
    try {
      const ep = await (endpoint ??= notaryStart());
      const r = await fetch(`http://127.0.0.1:${ep.port}/notary/status`, { headers: { authorization: `Bearer ${ep.token}` } });
      const m = (await r.json()) as { t?: unknown; mode?: unknown };
      on = m?.t === "notary/status" && typeof m.mode === "string" && m.mode !== "off";
      if (r.status === 401) endpoint = null;
    } catch {
      endpoint = null;
    }
    ready = { on, at: Date.now() };
    return on;
  }
  return {
    kind: "solo",
    where: NOT_SET_UP,
    ready: readyNow,
    draft: (text, counterparties) => post<NotaryDraftedMsg | NotaryRefusedMsg>("/notary/draft", { requestId: requestId(), text, counterparties }),
    review: (draft, originalText) => post<NotaryOpinionMsg | NotaryRefusedMsg>("/notary/review", { requestId: requestId(), draft, originalText }),
  };
}

const OFF: NotaryClient = {
  kind: "off",
  where: NOT_SET_UP,
  draft: async () => ({ t: "notary/off", message: NOT_SET_UP }),
  review: async () => ({ t: "notary/off", message: NOT_SET_UP }),
  ready: async () => false,
};

/** The Notary for this game: the room's, this Mac's, a page's own (window.__LL_NOTARY__), or none. */
export function notaryFor(source: GameSource, view: () => SeatView | null): NotaryClient {
  const own = (globalThis as { __LL_NOTARY__?: NotaryClient }).__LL_NOTARY__;
  if (own && typeof own.draft === "function" && typeof own.review === "function") return typeof own.ready === "function" ? own : { ...own, ready: async () => true };
  if (source.kind === "room" && typeof (source as Partial<RoomLike>).notary === "function") return roomClient(source as RoomLike);
  if (source.kind === "local" && canHost()) return soloClient(view);
  return OFF;
}
