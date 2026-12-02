/**
 * The Court's lines as the screens write them (pure: no DOM). The suit the "File a suit" sheet describes (court.ts),
 * and the sums a case letter lets the player write beside a key (the Post). Every line starts from the Docket's; the
 * engine judges what is written (a dry run, then the action).
 */
import type { DocketItem, GameState, SeatId } from "@lien/engine";
import { filingCost } from "@lien/engine/src/modules/contracts/court";
import type { CounselTier } from "@lien/engine/src/modules/contracts/judge";
import { fl } from "./model";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The claim moves in ƒ50 steps on the sheet. */
export const CLAIM_STEP = 5_000;
/** A general claim starts at ƒ100 (the sheet's starting figure; the engine caps and judges it). */
export const GENERAL_CLAIM_START = 10_000;

export interface SuitDraft {
  defendant: SeatId | null;
  /** The breach the suit is about ("<contract>/<clause>"), or null for a general claim. */
  grounds: string | null;
  claimCents: number;
  counsel: CounselTier;
}

export const groundsKey = (a: { contract?: unknown; clause?: unknown }) => `${String(a.contract)}/${a.clause == null ? "" : String(a.clause)}`;

/** The Docket's suit lines (a breach of a registered contract), by defendant. */
export function suitLines(docket: DocketItem[], defendant?: SeatId | null): DocketItem[] {
  return docket.filter((d) => d.action.type === "contracts/fileSuit" && (d.action as Any).contract && (defendant == null || (d.action as Any).defendant === defendant));
}

/** The suit the sheet's fields describe, as a line (its cost the engine's filing and counsel fees). */
export function suitLine(st: GameState, me: SeatId, draft: SuitDraft, docket: DocketItem[], name: (s: SeatId) => string): DocketItem | null {
  if (!draft.defendant) return null;
  const base = draft.grounds ? suitLines(docket, draft.defendant).find((d) => groundsKey(d.action as Any) === draft.grounds) ?? null : null;
  const [contract, clause] = base ? [(base.action as Any).contract as string, ((base.action as Any).clause as string | null) ?? null] : [null, null];
  const action = { type: "contracts/fileSuit", seat: me, defendant: draft.defendant, contract, clause, claimCents: draft.claimCents, counsel: draft.counsel } as unknown as DocketItem["action"];
  // the claim's kind is the Docket's word for a breach ("exact claim: …"); a claim with no contract is ambiguous
  const kind: "exact" | "ambiguous" = base && /^exact\b/.test(base.hint ?? "") ? "exact" : "ambiguous";
  let cost = 0;
  try {
    cost = filingCost(st, { plaintiff: me, defendant: draft.defendant, contract, clause, claimCents: draft.claimCents, counsel: draft.counsel }, kind);
  } catch {
    cost = 0;
  }
  const same = base && JSON.stringify(base.action) === JSON.stringify(action);
  const line: DocketItem = {
    action,
    label: `Sue ${name(draft.defendant)} for ${fl(draft.claimCents)}${base ? ` for breach of ${contract}${clause ? `/${clause}` : ""}` : ", a general claim"}`,
    group: "Court",
    hint: base?.hint ?? "ambiguous claim: judged in 1+ quarters; places a lien",
    cost,
    available: same ? base!.available !== false : true,
  };
  if (same && base!.available === false && base!.reason) line.reason = base!.reason;
  return line;
}

/**
 * The keys that name a sum the player may write beside them, and the field of the Docket line that carries it: a
 * settlement offered and a counter-claim (a case letter), and a rescue offered to a rival short of cash (its letter).
 */
export const SUM_FIELD: Record<string, "cents" | "claimCents"> = {
  "contracts/offerSettlement": "cents",
  "contracts/counterSue": "claimCents",
  "banking/offerRescue": "cents",
};

/** Which written sum a line takes: one per case (settlement, counter-claim), one per rescued seat. */
export function sumKey(d: DocketItem): string {
  const a = d.action as Any;
  return `${d.action.type}:${String(d.action.type === "banking/offerRescue" ? a.target : a.case)}`;
}

/**
 * A Docket line with the sum the player wrote (undefined: the Docket's own). `refusal` is the engine's dry run of the
 * written line: "" when it would be taken, a reason when not, undefined when not yet asked (the key stays live and the
 * engine's answer to the press comes back on the letter).
 */
export function caseLineWithSum(d: DocketItem, cents: number | undefined, refusal: string | undefined): DocketItem {
  const field = SUM_FIELD[d.action.type];
  if (!field || cents === undefined || cents === (d.action as Any)[field]) return d;
  const a = d.action as Any;
  const action = { ...(d.action as object), [field]: cents } as unknown as DocketItem["action"];
  const label =
    d.action.type === "contracts/offerSettlement"
      ? `Offer to settle ${String(a.case)} for ${fl(cents)}`
      : d.action.type === "banking/offerRescue"
        ? `Offer to rescue ${String(a.target)}: ${fl(cents)} for their ${(a.squares as unknown[] | undefined)?.length ?? 0} deeds`
        : `${d.label} for ${fl(cents)}`;
  const out: DocketItem = { ...d, action, label, available: !refusal };
  if (refusal) out.reason = refusal;
  else delete out.reason;
  return out;
}

/** A rescue offered to the player (its letter): the Docket's lines that answer it (accept), or withdraw it (the rescuer). */
export function rescueLetterLines(docket: DocketItem[], offer: string): Array<[DocketItem, string]> {
  return docket
    .filter((d) => (d.action.type === "banking/acceptRescue" || d.action.type === "banking/withdrawRescue") && (d.action as Any).offer === offer)
    .map((d) => [d, d.action.type === "banking/acceptRescue" ? "Accept the rescue" : "Withdraw your rescue"] as [DocketItem, string]);
}
