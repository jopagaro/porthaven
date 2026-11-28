/**
 * Which Docket lines belong where in Chapter II. Selection only: every line, its label, its cost, its hint and (when
 * greyed) its reason are the engine's, untouched.
 */
import type { DocketItem } from "@lien/engine";

export const A = (d: DocketItem) => d.action as unknown as Record<string, unknown>;
const type = (d: DocketItem) => String(A(d).type);
const avail = (d: DocketItem) => d.available !== false;
/** Available lines first, then the greyed ones; the engine's order inside each. */
export const availableFirst = (ls: DocketItem[]) => [...ls.filter(avail), ...ls.filter((d) => !avail(d))];

export const borrowLines = (dk: DocketItem[]) => dk.filter((d) => type(d) === "banking/takeLoan");
export const repayLines = (dk: DocketItem[], position: string) => dk.filter((d) => type(d) === "banking/repay" && A(d).position === position);

/** The deed's mortgage lines: the property desk's; the bank's own only when the property desk offers none for it. */
export function mortgageLines(dk: DocketItem[], sq: number): DocketItem[] {
  const prop = dk.filter((d) => /^property\/(mortgage|redeem)$/.test(type(d)) && A(d).square === sq);
  if (prop.length) return prop;
  return dk.filter((d) => /^banking\/(mortgage|redeem)$/.test(type(d)) && A(d).square === sq);
}

export const hmBorrowLines = (dk: DocketItem[]) => dk.filter((d) => type(d) === "banking/hmBorrow");
export const hmKindLines = (dk: DocketItem[]) => dk.filter((d) => type(d) === "banking/hmPayInKind");
/** His other lines, one sheet each. */
export const HM_ONE = ["banking/hmSetRollover", "banking/hireBodyguards", "banking/payPoliceChief", "banking/hmReport", "banking/smuggle", "banking/refuseFavour"];
export const hmOneLines = (dk: DocketItem[]) => HM_ONE.flatMap((t) => dk.filter((d) => type(d) === t));

/** A stable key for a line (its action), to find it again in the next view. */
export const lineKey = (d: DocketItem) => JSON.stringify(d.action);
