// node privacy-selftest.mjs: the probe (privacy.js) must flag every kind of leak in frames shaped as the server sent
// them before the privacy fixes (exact cash, a Harbourmaster loan, Tips, a handshake, a sealed bid, a private action),
// and every edition-3 private field (see the second view below).

import { readFileSync } from "node:fs";
const logs = [];
let onmsg = null;
class FakeWS { constructor() { this.l = []; } addEventListener(t, f) { if (t === "message") onmsg = f; } send() {} }
globalThis.window = { __MPCFG: {}, webkit: { messageHandlers: { ctl: { postMessage: (m) => logs.push(m.log) } } }, WebSocket: FakeWS };
globalThis.setInterval = () => 0; globalThis.document = { getElementById: () => null, querySelectorAll: () => [] };
eval(readFileSync(new URL("./privacy.js", import.meta.url), "utf8"));
new window.WebSocket("ws://x");
const send = (m) => onmsg({ data: JSON.stringify(m) });
send({ t: "seat", seat: "s1" });
send({ t: "view", view: { version: 5, seat: "s1", docket: [], state: { status: "playing", ledger: { cash: { s0: 123456, s1: 99999, s2: 200000 } }, positions: { P1: { id: "P1", module: "banking", debtor: "s0", creditor: "HARBOURMASTER", terms: { loan: "harbourmaster" } } }, pending: [{ id: "p1", kind: "sealedAuction", data: { bids: { s0: 5000 } } }], modules: { bourse: { tips: { s2: [{}] } }, contracts: { contracts: { CT1: { id: "CT1", proposer: "s0", status: "active", draft: { parties: ["s0", "s2"], registered: false } } } } } } } });
send({ t: "events", from: 9, events: [{ type: "banking/hmLoan", seat: "s0" }], cause: { seat: "s0", type: "banking/hmBorrow" } });
// rules edition 3: the sectors' cash, the money supply's sector balances, the hidden phase and its trade factor, a gift on a
// contract this seat cannot see, a councillor's bonus toward another seat, another seat's telephone call, a sealed rate at
// the table, another seat's flows, another seat's election scores, the Day Book between two others, an unpaid claim
send({ t: "view", view: { version: 6, seat: "s1", docket: [], state: { status: "playing", config: { rulesVersion: 3 }, positions: { U1: { id: "U1", module: "property", kind: "unpaidRent", debtor: "s0", creditor: "s2", terms: {} } }, pending: [],
  ledger: { cash: { s1: 1000, ECONOMY: 5000000, PGZ: 1000 }, entityFlows: { s0: { "property:rent": 100 } } },
  modules: { bourse: { companies: { PGZ: {} } }, macro: { phase: null, ageInPhase: null, tradeFactorMilli: 1200, moneySupply: [{ quarter: 1, economyCents: 5 }], history: [] },
    contracts: { contracts: {}, gifts: [{ contract: "CT9", from: "s0", to: "s2", cents: 100, quarter: 1 }] },
    politics: { councillors: [{ id: "c1", bonus: { s0: 5, s1: 2 } }], race: { dark: { acts: [{ id: 1, seat: "s0", tool: "police" }], used: { "s0|police": 1 }, shields: {} } } },
    banking: { tableRequests: [{ id: "TR1", seat: "s0", bids: [{ seat: "s2", rateBp: 900, turn: 1 }] }] } } } } });
send({ t: "events", from: 20, events: [{ type: "politics/mayorElection", election: { quarter: 4, kind: "regular" }, scores: { s0: { c1: 3 }, s1: { c1: 1 } } }, { type: "macro/phaseChanged" }, { type: "politics/darkCall", seat: "s0" },
  { type: "core/journal", entry: { reason: "property:rent", postings: [{ from: "s0", to: "s2", cents: 100 }] } }], cause: { seat: "s0", type: "politics/dark" } });
console.log(logs.join("\n"));
const kinds = new Set(logs.map((l) => l.split(" ")[1]));
const want = ["exact-cash", "hm-loan", "tips", "contract", "sealed-bid", "private-event", "private-action",
  "sector-cash", "money-supply", "hidden-phase", "gift", "council-bonus", "dark-call", "table-bid", "flows", "election-scores", "day-book", "unpaid-claim"];
const missing = want.filter((k) => !kinds.has(k));
console.log(missing.length ? "FAIL the probe missed " + missing.join(", ") : "PASS the probe flags every kind");
process.exit(missing.length ? 1 : 0);
