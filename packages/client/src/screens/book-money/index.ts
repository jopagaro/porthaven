/**
 * Book Chapter II, Money (docs/ui/book-money.html, the approved look, made real; facts only).
 *
 * This folder is a chapter module, not a Book of its own: the Book shell (src/screens/book) calls
 * createMoneyChapter() and lets it draw the chapter's pages into its spread. See chapter.ts for the API and the
 * client README's "INTEGRATION" note for the shell's side.
 *
 * It also registers a small screen, "book-money", so any screen can open the chapter by name:
 *   ctx.open("book-money")                                 the summary
 *   ctx.open("book-money", "loans")                        a page: loans | credit | mortgages | harbour
 *   ctx.open("book-money", {page: "mortgages", square: 8}) a page with a deed selected
 *   ctx.open("book-money", {sheet: "borrow"})              a page with an action sheet open over it
 * It forwards to the Book (ctx.open("book", {chapter: "money", ...})) and never throws when the Book is absent.
 */
import "./money.css";
import { registerScreen } from "../../game/screens";

export { createMoneyChapter, type MoneyChapter, type MoneyHost, type MoneyPageId } from "./chapter";
export { MONEY_PAGES, MONEY_FOLIO } from "./pages";
export { readMoney, type MoneyFacts } from "./facts";

registerScreen({
  id: "book-money",
  title: "The Book · Money",
  order: 401,
  init(ctx) {
    return {
      open(arg?: unknown) {
        try {
          const o = typeof arg === "string" ? { page: arg } : arg && typeof arg === "object" ? (arg as Record<string, unknown>) : {};
          ctx.open("book", { chapter: "money", page: typeof o.page === "string" ? o.page : "money", ...o });
        } catch (e) {
          console.warn("[book-money] the Book could not be opened", e);
        }
      },
      close() {
        try {
          ctx.close("book");
        } catch {
          /* nothing open */
        }
      },
    };
  },
});
