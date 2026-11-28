/**
 * @lien/server/browser: the browser-safe half of the server package.
 *
 * Everything here is pure TypeScript with no Node APIs (no node:*, no ws), so the
 * client (packages/client) can build a seat's view exactly as the room server does:
 * who must act, the answers to a pending decision, redaction, the post, the view
 * itself, and save files (state hash + replay). The wire protocol's types come too,
 * so a future RoomSource speaks the same shapes.
 *
 * test/browser-safe.test.ts checks that nothing reachable from this file imports a
 * Node module.
 */
export * from "./act";
export * from "./choosers";
export * from "./redact";
export * from "./post";
export * from "./view";
export * from "./save";
export * from "./protocol";
export * from "./clocks";
