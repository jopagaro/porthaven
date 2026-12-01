/**
 * The Market (Book chapter III) and the Terminal.
 *
 * Registers one screen, "terminal" (the Bourse Quotation Service, Model 7: ./terminal.ts). Opened with
 * ctx.open("terminal", {opener?, ticker?, fn?, side?, qty?}). Integration (not done here): the board's Bourse door and T
 * should call ctx.open("terminal", {opener}) instead of its M1 "bourse" quote board. Esc (the desk) clears the command
 * line, then the staged order, then switches the set off.
 *
 * Exports the Book's chapter module (./chapter.ts): createMarketChapter(ctx, host) draws Chapter III's four spreads
 * into the Book shell's two page sections. The Book (src/screens/book) should mount it for its "market" chapter (pages
 * market/order/boardroom/bonds/margin; see ChapterHost in ./chapter.ts); this folder does not touch the Book. ./harness.ts shows
 * the wiring with the Book's own binding.
 *
 * Both work on other players' turns: the Bourse's lines are off-turn lines in the engine (it greys the rest).
 */
import "./market.css";
import { registerScreen } from "../../game/screens";
import { createTerminal } from "./terminal";

export { createMarketChapter, MARKET_PAGES, type ChapterHost, type MarketArg, type MarketChapter, type MarketPage } from "./chapter";

registerScreen({
  id: "terminal",
  title: "The Terminal (Bourse Quotation Service)",
  order: 470,
  init(ctx) {
    if (typeof document === "undefined" || !ctx.mount) return {};
    let term: ReturnType<typeof createTerminal>;
    try {
      term = createTerminal(ctx);
    } catch (e) {
      console.error("[terminal] could not start", e);
      return {};
    }
    (window as unknown as { __terminal: unknown }).__terminal = term;
    return {
      onView: (v) => term.onView(v),
      open: (arg) => term.open(arg),
      close: (reason) => term.close(reason),
      isOpen: () => term.isOpen(),
    };
  },
});
