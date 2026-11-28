// node privacy-selftest.mjs: the probe (privacy.js) must flag every kind of leak in frames shaped as the server sent
// them before the privacy fixes (exact cash, a Harbourmaster loan, Tips, a handshake, a sealed bid, a private action).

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
console.log(logs.join("\n"));
const kinds = new Set(logs.map((l) => l.split(" ")[1]));
const want = ["exact-cash", "hm-loan", "tips", "contract", "sealed-bid", "private-event", "private-action"];
const missing = want.filter((k) => !kinds.has(k));
console.log(missing.length ? "FAIL the probe missed " + missing.join(", ") : "PASS the probe flags every kind");
process.exit(missing.length ? 1 : 0);
