import { applyAs } from "../../helpers/turn";
import { describe, expect, it } from "vitest";
import { cloneRng, deepClone, nextInt, type GameState, type SeatId } from "../../../src/index";
import {
  buildJudgeBrief,
  configureContractsHost,
  contractsDocket,
  docketBacklog,
  fallbackRuling,
  onJuryDuty,
  plaintiffWinBp,
  reputationDelta,
  resetContractsHost,
  sanitizeRuling,
  scandalDelta,
} from "../../../src/modules/contracts";
import { courtSquare } from "../../../src/modules/contracts/court";
import {
  act,
  clause,
  cst,
  draft,
  draftCtx,
  E,
  expectFail,
  finishTurn,
  fresh,
  give,
  ofType,
  relay,
  runQuarter,
  setCash,
  signAll,
  toNextQuarter,
} from "./helpers";

/** A registered contract whose at_quarter(1) payment s1 → s0 of ƒ3,000 is breached (no penalty). */
function breached(seats = 2): { state: GameState; id: string } {
  const s = fresh(seats);
  const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 300_000 }, { trigger: { kind: "at_quarter", n: 1 } })], { expiryQuarter: 6 }));
  const t = r.state;
  setCash(t, "s1", 0);
  return { state: toNextQuarter(t), id: r.id };
}

const file = (s: GameState, id: string, over: Record<string, unknown> = {}) =>
  act(s, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: id, clause: "c1", claimCents: 300_000, counsel: "clerk", ...over } as never);

describe("filing (§14.1)", () => {
  it("exact claim: ƒ100 + counsel, a cash lien equal to the claim, summary judgment at quarter end", () => {
    const b = breached();
    let s = b.state;
    expect(cst(s).contracts[b.id]!.breaches).toHaveLength(1);
    setCash(s, "s1", 100_000);
    const s0 = s.ledger.cash.s0!;
    const f = file(s, b.id);
    const k = Object.values(cst(f.state).cases)[0]!;
    expect(s0 - f.state.ledger.cash.s0!).toBe(15_000);
    expect(k.kind).toBe("exact");
    expect(k.hearingQuarter).toBe(s.clock.quarter);
    expect(k.courtBondCents).toBe(100_000);
    expect(f.state.ledger.cash.s1).toBe(0);
    expect(f.state.ledger.cash.ESCROW).toBe(100_000);
    // Judgment: plaintiff wins 100%; damages = actual loss (clerk vs self-represented: ×1.0).
    const q = runQuarter(f.state);
    const j = ofType(q.events, "contracts/judgment")[0]!;
    expect(j.outcome.plaintiffWins).toBe(true);
    expect(j.outcome.pBp).toBe(10_000);
    expect(j.outcome.damagesCents).toBe(300_000);
    expect(j.outcome.paidCents).toBeGreaterThanOrEqual(100_000);
    expect(q.state.ledger.cash.ESCROW).toBe(0);
    const debt = Object.values(q.state.positions).find((p) => p.kind === "judgment" && p.terms["case"] === k.id)!;
    expect(debt.principal + j.outcome.paidCents).toBe(300_000);
    expect(debt.terms["garnishBp"]).toBe(5000);
    expect(reputationDelta(q.state, "s1")).toBe(-15);
  });

  it("an exact claim with no breach in the log is dismissed as frivolous", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 1_000 }, { trigger: { kind: "at_quarter", n: 2 } })], { expiryQuarter: 3 }));
    const f = file(r.state, r.id, { claimCents: 1_000 });
    const q = runQuarter(f.state);
    const j = ofType(q.events, "contracts/judgment")[0]!;
    expect(j.outcome.plaintiffWins).toBe(false);
    expect(j.outcome.frivolous).toBe(true);
    expect(scandalDelta(q.state, "s0")).toBe(5);
    expect(reputationDelta(q.state, "s0")).toBe(-5);
    const pen = ofType(q.events, "core/journal").find((x) => x.entry.reason === "contracts:frivolousSuit")!;
    expect(pen.entry.postings).toEqual([{ from: "s0", to: "s1", cents: 10_000 }]);
  });

  it("counsel moves exact damages ±10% per tier (capped at the claim)", () => {
    const b = breached();
    const f = file(b.state, b.id, { counsel: "silk", claimCents: 500_000 });
    const q = runQuarter(f.state);
    expect(ofType(q.events, "contracts/judgment")[0]!.outcome.damagesCents).toBe(390_000); // 3,000 × 1.30
  });

  it("the Barrister background pays half filing and counsel fees", () => {
    resetContractsHost();
    const s = E.newGame({ seats: [{ kind: "human", background: "barrister" }], seatCount: 2, seed: 3, rulesVersion: 2 });
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "gentleman", party: "s1", beneficiary: "s0", text: "keeps the peace" })], { expiryQuarter: 4 }));
    const before = r.state.ledger.cash.s0!;
    const f = act(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "c1", claimCents: 2_000, counsel: "solicitor" });
    expect(before - f.state.ledger.cash.s0!).toBe(10_000 + 10_000); // ƒ200/2 + ƒ200/2
  });

  it("rejects suits on handshakes, against oneself, duplicates and over the cap", () => {
    const b = breached();
    expectFail(() => E.apply(b.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s0", contract: b.id, clause: "c1", claimCents: 1, counsel: "clerk" }), "CONTRACTS_CANNOT_FILE");
    expectFail(() => E.apply(b.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 10_000_000, counsel: "clerk" }), "CONTRACTS_CANNOT_FILE");
    const f = file(b.state, b.id);
    expectFail(() => E.apply(f.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 1_000, counsel: "clerk" }), "CONTRACTS_CANNOT_FILE");
  });
});

function gentleman(seats = 2) {
  const s = fresh(seats);
  return signAll(s, draft(["s0", "s1"], [clause("g", { kind: "gentleman", party: "s1", beneficiary: "s0", text: "act in good faith toward my Canal holdings" })], {
    expiryQuarter: 8,
    collateral: [{ party: "s1", asset: { kind: "cash", cents: 50_000 } }],
  }));
}

describe("ambiguous claims (§14.3)", () => {
  it("take 1 + backlog quarters; backlog is 1 per 3 open cases (max 2)", () => {
    const r = gentleman(4);
    expect(docketBacklog(r.state)).toBe(0);
    let s = r.state;
    for (const d of ["s1", "s2", "s3"] as const) s = act(s, { type: "contracts/fileSuit", seat: "s0", defendant: d, contract: null, clause: null, claimCents: 1_000, counsel: "clerk" }).state;
    expect(docketBacklog(s)).toBe(1);
    const f = act(s, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "g", claimCents: 50_000, counsel: "clerk" });
    const k = Object.values(cst(f.state).cases).find((x) => x.contract === r.id)!;
    expect(k.kind).toBe("ambiguous");
    expect(k.hearingQuarter).toBe(s.clock.quarter + 2);
  });

  it("P(plaintiff) = clamp(0.50 + evidence + counsel diff + rep diff/200 + temperament, 0.05, 0.95)", () => {
    const r = gentleman();
    const f = act(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "g", claimCents: 50_000, counsel: "solicitor" });
    const k = Object.values(cst(f.state).cases)[0]!;
    configureContractsHost({ reputation: (_s, seat) => (seat === "s0" ? 70 : 40) });
    const t = k.judge.temperamentBp;
    expect(plaintiffWinBp(f.state, k, 0)).toBe(5000 + 1000 + 1500 + t);
    expect(plaintiffWinBp(f.state, k, 3000)).toBe(Math.min(9500, 5000 + 3000 + 1000 + 1500 + t));
    expect(plaintiffWinBp(f.state, k, -3000)).toBe(Math.max(500, 5000 - 3000 + 1000 + 1500 + t));
    configureContractsHost({ reputation: (_s, seat) => (seat === "s0" ? 0 : 100) });
    expect(plaintiffWinBp(f.state, k, -3000)).toBe(500);
    resetContractsHost();
  });

  it("the Judge's ruling is stored as data, capped at 2× face, and decides the evidence score; the verdict follows the court stream", () => {
    const r = gentleman();
    let s = act(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "g", claimCents: 50_000, counsel: "clerk" }).state;
    const k = Object.values(cst(s).cases)[0]!;
    const capped = sanitizeRuling(s, k, { liable: true, evidenceBp: 9999, damagesCents: 99_999_999, remedies: [{ kind: "garnishment", bp: 2500 }, { kind: "bogus" }], reasoning: "x" })!;
    expect(capped.evidenceBp).toBe(3000);
    expect(capped.damagesCents).toBe(2 * 50_000); // stake = collateral ƒ500
    expect(capped.remedies).toEqual([{ kind: "garnishment", bp: 2500 }]);
    expect(sanitizeRuling(s, k, { liable: "yes" })).toBeNull();
    expectFail(() => E.apply(s, { type: "contracts/submitRuling", case: k.id, ruling: { nonsense: 1 } as never }), "INVALID_ARGUMENT");
    s = act(s, { type: "contracts/submitRuling", case: k.id, ruling: { liable: true, evidenceBp: 2500, damagesCents: 40_000, remedies: [{ kind: "damages" }], reasoning: "clear bad faith" } }).state;
    expect(cst(s).cases[k.id]!.ruling!.evidenceBp).toBe(2500);
    // Predict the verdict from the court stream.
    const expectedP = plaintiffWinBp(s, cst(s).cases[k.id]!, 2500);
    let t = toNextQuarter(s); // hearing is next quarter
    const pre = deepClone(t);
    const roll = nextInt(cloneRng(pre.rng["court"]!), 0, 9999);
    const q = runQuarter(t);
    const j = ofType(q.events, "contracts/judgment")[0]!;
    expect(j.outcome.source).toBe("judge");
    expect(j.outcome.pBp).toBe(expectedP);
    expect(j.outcome.roll).toBe(roll);
    expect(j.outcome.plaintiffWins).toBe(roll < expectedP);
    if (j.outcome.plaintiffWins) expect(j.outcome.damagesCents).toBe(40_000);
    expect(buildJudgeBrief(s, k.id)!.damagesCapCents).toBe(100_000);
  });

  it("the offline rule table: no evidence → −0.25; recorded breach → +0.20 (+0.05 prompt)", () => {
    const b = breached();
    const s = act(b.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: null, clause: null, claimCents: 1_000, counsel: "clerk" }).state;
    const k = Object.values(cst(s).cases)[0]!;
    expect(fallbackRuling(s, k.id).evidenceBp).toBe(-2500 + 500); // prior breach elsewhere counts as prior conduct
    const f2 = file(b.state, b.id).state;
    const k2 = Object.values(cst(f2).cases)[0]!;
    expect(fallbackRuling(f2, k2.id).evidenceBp).toBe(2500);
  });
});

describe("settlement (§14.4)", () => {
  it("accepting pays from the court bond first and closes the case", () => {
    const b = breached();
    let s = b.state;
    setCash(s, "s1", 50_000);
    s = file(s, b.id).state;
    const k = Object.values(cst(s).cases)[0]!;
    s = act(s, { type: "contracts/offerSettlement", seat: "s1", case: k.id, cents: 40_000 }).state;
    const offer = cst(s).cases[k.id]!.offers[0]!;
    expectFail(() => E.apply(s, { type: "contracts/answerSettlement", seat: "s1", case: k.id, offer: offer.id, accept: true }), "ILLEGAL_ACTION");
    const s0 = s.ledger.cash.s0!;
    const a = act(s, { type: "contracts/answerSettlement", seat: "s0", case: k.id, offer: offer.id, accept: true });
    expect(a.state.ledger.cash.s0! - s0).toBe(40_000);
    expect(a.state.ledger.cash.s1).toBe(10_000); // bond remainder returned
    expect(cst(a.state).cases[k.id]!.status).toBe("settled");
    expect(a.state.ledger.cash.ESCROW).toBe(0);
  });

  it("offer-to-settle: rejecting more than you then win costs the defendant's fees", () => {
    // Ambiguous gentleman's suit: the defendant hires counsel, offers ƒ900; the plaintiff rejects.
    const r = gentleman();
    let s = act(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "g", claimCents: 1_000, counsel: "clerk" }).state;
    const k = Object.values(cst(s).cases)[0]!;
    give(s, "s1", 100_000);
    s = act(s, { type: "contracts/hireCounsel", seat: "s1", case: k.id, tier: "solicitor" }).state;
    s = act(s, { type: "contracts/offerSettlement", seat: "s1", case: k.id, cents: 90_000 }).state;
    s = act(s, { type: "contracts/answerSettlement", seat: "s0", case: k.id, offer: cst(s).cases[k.id]!.offers[0]!.id, accept: false }).state;
    const q = runQuarter(toNextQuarter(s));
    const ots = ofType(q.events, "core/journal").filter((x) => x.entry.reason === "contracts:offerToSettle");
    expect(ots).toHaveLength(1);
    expect(ots[0]!.entry.postings).toEqual([{ from: "s0", to: "s1", cents: 20_000 }]);
  });
});

describe("appeals and counter-suits (§14.6)", () => {
  it("one appeal by the loser, fee 2× filing, heard next quarter; reverses with 25% + counsel difference", () => {
    const b = breached();
    let s = runQuarter(file(b.state, b.id).state).state;
    const k = Object.values(cst(s).cases)[0]!;
    expect(k.status).toBe("judged");
    expectFail(() => E.apply(s, { type: "contracts/appeal", seat: "s0", case: k.id, counsel: "clerk" }), "CONTRACTS_CANNOT_APPEAL");
    give(s, "s1", 500_000);
    const c1 = s.ledger.cash.s1!;
    s = act(s, { type: "contracts/appeal", seat: "s1", case: k.id, counsel: "silk" }).state;
    expect(c1 - s.ledger.cash.s1!).toBe(20_000 + 120_000);
    expectFail(() => applyAs(E, s, { type: "contracts/appeal", seat: "s1", case: k.id, counsel: "silk" }), "CONTRACTS_CANNOT_APPEAL");
    const t = toNextQuarter(s);
    const roll = nextInt(cloneRng(t.rng["court"]!), 0, 9999);
    const q = runQuarter(t);
    const d = ofType(q.events, "contracts/appealDecided")[0]!;
    expect(d.pBp).toBe(2500 + 3000 - 0); // silk vs clerk
    expect(d.roll).toBe(roll);
    expect(d.reversed).toBe(roll < 5500);
    const after = cst(q.state).cases[k.id]!;
    expect(after.status).toBe("closed");
    if (d.reversed) {
      expect(after.outcome!.plaintiffWins).toBe(false);
      expect(reputationDelta(q.state, "s1")).toBe(0);
      expect(Object.values(q.state.positions).filter((p) => p.kind === "judgment" && p.terms["case"] === k.id && p.status === "open")).toHaveLength(0);
    }
  });

  it("a counter-suit joins the case at the same filing fee and is heard together", () => {
    const b = breached();
    let s = file(b.state, b.id).state;
    const k = Object.values(cst(s).cases)[0]!;
    give(s, "s1", 100_000);
    const c1 = s.ledger.cash.s1!;
    s = act(s, { type: "contracts/counterSue", seat: "s1", case: k.id, claimCents: 5_000, counsel: "clerk" }).state;
    expect(c1 - s.ledger.cash.s1!).toBe(10_000 + 5_000);
    const kc = Object.values(cst(s).cases).find((x) => x.counterOf === k.id)!;
    expect(kc.hearingQuarter).toBe(k.hearingQuarter);
    expect(kc.plaintiff).toBe("s1");
    const q = runQuarter(s);
    expect(ofType(q.events, "contracts/judgment")).toHaveLength(2);
  });

  it("withdrawing lifts the liens; fees are not refunded", () => {
    const b = breached();
    let s = b.state;
    setCash(s, "s1", 10_000);
    s = file(s, b.id).state;
    const k = Object.values(cst(s).cases)[0]!;
    const w = act(s, { type: "contracts/withdrawSuit", seat: "s0", case: k.id });
    expect(w.state.ledger.cash.s1).toBe(10_000);
    expect(cst(w.state).cases[k.id]!.status).toBe("withdrawn");
  });
});

describe("ambiguous breaches open cases automatically; injunctions and contempt", () => {
  it("vote_with 'support' breach → automatic case; an injunction violation is contempt", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [
      clause("v", { kind: "vote_with", party: "s1", other: "s0", items: "support" }),
      clause("r", { kind: "restrict", party: "s1", beneficiary: "s0", what: "no_build", target: { kind: "square", square: 21 } }, { governing: "ambiguous" }),
    ], { expiryQuarter: 8, collateral: [{ party: "s1", asset: { kind: "cash", cents: 20_000 } }] }));
    let t = act(r.state, relay({ type: "contracts/voteCast", party: "s0", item: "M1", vote: "yes" })).state;
    t = act(t, relay({ type: "contracts/voteCast", party: "s1", item: "M1", vote: "no" })).state;
    const c = cst(t).contracts[r.id]!;
    expect(c.breaches[0]!.kind).toBe("vote");
    expect(c.breaches[0]!.ambiguous).toBe(true);
    const k = Object.values(cst(t).cases)[0]!;
    expect(k.automatic).toBe(true);
    expect(k.plaintiff).toBe("s0");
    // Restrict breach joins its own automatic case; fallback remedy includes an injunction.
    t = act(t, relay({ type: "contracts/performed", party: "s1", act: "build", square: 21, ticker: null })).state;
    const kr = Object.values(cst(t).cases).find((x) => x.clause === "r")!;
    expect(kr).toBeDefined();
    // Force the restrict case to a plaintiff win by submitting a strong ruling.
    t = act(t, { type: "contracts/submitRuling", case: kr.id, ruling: { liable: true, evidenceBp: 3000, damagesCents: 1_000, remedies: [{ kind: "injunction", what: "no_build", target: { kind: "square", square: 21 }, quarters: 4 }], reasoning: "" } }).state;
    configureContractsHost({ reputation: (_s, seat) => (seat === "s0" ? 100 : 0) });
    const q = runQuarter(toNextQuarter(t));
    const jr = ofType(q.events, "contracts/judgment").find((e) => e.case === kr.id)!;
    expect(jr.outcome.pBp).toBe(9500);
    if (jr.outcome.plaintiffWins) {
      expect(cst(q.state).injunctions.some((i) => i.caseId === kr.id)).toBe(true);
      const v = act(q.state, relay({ type: "contracts/performed", party: "s1", act: "build", square: 21, ticker: null }));
      expect(ofType(v.events, "contracts/contempt")).toHaveLength(1);
      expect(cst(v.state).contempt[0]!.handled).toBe(false); // no events module to gaol in this harness
    }
    resetContractsHost();
  });
});

function forceCourtRoll(s: GameState, target: number): void {
  const st = cloneRng(s.rng["court"] ?? cloneRng({ s: [1, 2, 3, 4], spare: null }));
  for (let i = 0; i < 500; i++) {
    const snap = cloneRng(st);
    if (nextInt(st, 1, 6) === target) {
      s.rng["court"] = snap;
      return;
    }
  }
  throw new Error("no roll");
}

function landOnCourt(s: GameState, seat: SeatId, target: number) {
  const d = draftCtx(s);
  forceCourtRoll(d.state, target);
  courtSquare(d.ctx, seat);
  return d;
}

describe("the Court of Chancery square (§14.7)", () => {
  it("5: jury duty pays ƒ50 and costs the next desk phase", () => {
    const s = fresh();
    const d = landOnCourt(s, "s0", 5);
    expect(d.state.ledger.cash.s0! - s.ledger.cash.s0!).toBe(5_000);
    expect(cst(d.state).juryDuty.s0!.pending).toBe(true);
    let t = finishTurn(finishTurn(d.state)); // s0's turn, then s1's: now s0's next turn
    expect(t.turn.active).toBe("s0");
    expect(onJuryDuty(t, "s0")).toBe(true);
    expectFail(() => E.apply(t, { type: "contracts/propose", seat: "s0", draft: draft(["s0", "s1"], [clause("c", { kind: "pay", from: "s0", to: "s1", cents: 1 })]) }), "CONTRACTS_JURY_DUTY");
    expect(contractsDocket(t, "s0").every((l) => !l.available)).toBe(true);
    t = finishTurn(t);
    expect(onJuryDuty(t, "s0")).toBe(false);
  });

  it("6: clerk's favour moves your waiting case to this quarter's hearing", () => {
    const r = gentleman();
    const s = act(r.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: r.id, clause: "g", claimCents: 1_000, counsel: "clerk" }).state;
    const d = landOnCourt(s, "s0", 6);
    expect(Object.values(cst(d.state).cases)[0]!.hearingQuarter).toBe(s.clock.quarter);
  });

  it("3–4: summons lets the richest disputant file fee-free", () => {
    const b = breached();
    const d = landOnCourt(b.state, "s1", 3);
    expect(cst(d.state).freeFilings).toEqual([{ seat: "s0", against: "s1", untilQuarter: b.state.clock.quarter + 1 }]);
    const c0 = d.state.ledger.cash.s0!;
    const f = act(d.state, { type: "contracts/fileSuit", seat: "s0", defendant: "s1", contract: b.id, clause: "c1", claimCents: 300_000, counsel: "clerk" });
    expect(c0 - f.state.ledger.cash.s0!).toBe(5_000); // counsel only
    expect(cst(f.state).freeFilings).toEqual([]);
  });

  it("1–2: audit fines undeclared handshake flows 25% (no politics module), scandal +5", () => {
    const s = fresh();
    const r = signAll(s, draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s1", to: "s0", cents: 40_000 })], { registered: false }));
    const due = cst(r.state).contracts[r.id]!.dues[0]!;
    const p = act(r.state, { type: "contracts/perform", seat: "s1", contract: r.id, due: due.id }).state;
    const d = landOnCourt(p, "s1", 1);
    const a = ofType(d.events, "contracts/audited")[0]!;
    expect(a.flowsCents).toBe(40_000);
    expect(a.fineCents).toBe(10_000);
    expect(cst(d.state).scandal.s1).toBe(5);
  });
});
