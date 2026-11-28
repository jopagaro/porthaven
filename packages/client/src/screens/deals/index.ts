/**
 * Deals (Chapter IV) and the Post, M2: the deal sheet, the Post's letters, and the Book's Chapter IV pages.
 *
 *   "deals"     the deal sheet (composer.ts): ctx.open("deals", {to?, square?, give?, get?, counter?, opener?, parent?}).
 *               It opens over whatever panel is on top (the Book, a letter) and its result comes back on the sheet.
 *   "letters"   the Post (post/index.ts): ctx.open("letters", {opener?, letter?}).
 *   Chapter IV  createDealsChapter(ctx) (chapter.ts): the pages the Book shell binds ("deals", "dealsFile").
 *
 * THE CLIENT NEVER COMPUTES A RULE: every key is a Docket line or the engine's judgement of a draft; every greyed
 * reason, fee and term is the engine's; animations come from events. See README "Deals and the Post".
 */
import { registerScreen } from "../../game/screens";
import { createComposer, type DealsArg } from "./composer";
import "./deals.css";
import "./post/index";

export { createDealsChapter, DEALS_PAGES, DEALS_FOLIO, type DealsChapter, type DealsChapterHost, type DealsPage } from "./chapter";
export type { DealsArg } from "./composer";

registerScreen({
  id: "deals",
  title: "Deals: the deal sheet",
  order: 470,
  init(ctx) {
    if (!ctx.desk) return {};
    try {
      const sheet = createComposer(ctx);
      (window as unknown as { __deals?: unknown }).__deals = sheet;
      return {
        onView: (v) => sheet.onView(v),
        open: (arg) => sheet.open((arg ?? {}) as DealsArg),
        close: (reason) => sheet.close(reason),
        isOpen: () => sheet.isOpen(),
      };
    } catch (e) {
      console.error("[deals] failed to start", e);
      return {};
    }
  },
});
