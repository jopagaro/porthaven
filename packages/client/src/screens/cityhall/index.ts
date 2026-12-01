/**
 * City Hall: Book chapter V (chapter.ts, hosted by the Book shell) and the council chamber scene (council.ts).
 *
 * This file registers the **council** screen: the chamber that plays the council's sitting at the close of the
 * quarter, from the engine's events. It claims `politics/vote` with a holding animator: on the first vote of a batch
 * it gathers every vote of that batch (and the events that followed each), and, when the player is party to one of
 * the motions (sponsored it, declared a stance, or it names the player's holdings), plays the sitting and holds the
 * queue until the player leaves the chamber. Skipping to the player's turn (a.instant) plays nothing: the Gazette
 * reports the votes.
 *
 * Rules edition 3 adds election night: a politics/mayorElection in the batch (not an acclamation) plays the wards, the
 * ballot, the vote and the return after the motions (or alone, when the player is party to none of them).
 *
 * Others may call:
 *   ctx.open("council", {events, before?, after})   play the sitting in those events (any motion, party to or not)
 *   ctx.open("council", "last")                     replay the last sitting the player was shown
 *   ctx.close("council")                            leave at once
 *
 * The Book hosts chapter V through createHallChapter(ctx, host) (see chapter.ts and the README's INTEGRATION notes).
 */
import type { GameEvent } from "@lien/engine";
import { registerScreen } from "../../game/screens";
import type { SeatView } from "../../source/types";
import { ChamberScene, sittingFrom, type Sitting } from "./council";

export { createHallChapter, type HallArg, type HallChapter, type HallHost } from "./chapter";
export { HALL_PAGES, HALL_FOLIO, type HallPage } from "./pages";

type CouncilArg = "last" | { events: GameEvent[]; before?: SeatView | null; after: SeatView; quick?: boolean };

registerScreen({
  id: "council",
  title: "The council chamber",
  order: 520,
  init(ctx) {
    if (typeof document === "undefined" || !ctx.mount) return {};
    let scene: ChamberScene | null = null;
    try {
      scene = new ChamberScene(ctx.mount, () => ctx.desk);
    } catch (e) {
      console.error("[council] the chamber could not be built", e);
      return {};
    }
    let lastSitting: Sitting | null = null;

    ctx.animators.on(
      "politics/vote",
      async (ev, a) => {
        const evs = a.batch.events;
        const first = evs.find((e) => e.type === "politics/vote");
        if (first !== ev || a.instant || !scene) return;
        const s = sittingFrom(evs, ctx.view(), a.batch.view, ctx.seat);
        if (!s) return;
        // Election night (edition 3) plays for every seat; the motions only when the player is party to one of them.
        if (!s.motions.some((m) => m.partyTo)) {
          if (!s.election) return;
          s.motions = [];
        }
        lastSitting = s;
        await scene.play(s);
      },
      { hold: true },
    );

    // Election night with no motion heard at the sitting (a quiet fourth quarter, or a vacancy): the same scene.
    ctx.animators.on(
      "politics/mayorElection",
      async (_ev, a) => {
        const evs = a.batch.events;
        if (a.instant || !scene || evs.some((e) => e.type === "politics/vote")) return;
        const s = sittingFrom(evs, ctx.view(), a.batch.view, ctx.seat);
        if (!s?.election) return;
        lastSitting = s;
        await scene.play(s);
      },
      { hold: true },
    );

    ctx.bus.on("batch", ({ batch }) => {
      if (batch.reset && scene?.isOpen) scene.abort();
    });

    const api = {
      open(arg?: unknown) {
        if (!scene) return;
        const x = arg as CouncilArg | undefined;
        if (x === "last" || x === undefined) {
          if (lastSitting) void scene.play(lastSitting);
          return;
        }
        if (x && typeof x === "object" && Array.isArray(x.events) && x.after) {
          const s = sittingFrom(x.events, x.before ?? ctx.view(), x.after, ctx.seat);
          if (s) {
            lastSitting = s;
            void scene.play(s, { quick: !!x.quick });
          }
        }
      },
      close() {
        scene?.abort();
      },
      isOpen: () => !!scene?.isOpen,
    };
    (window as unknown as { __council: unknown }).__council = {
      get phase() {
        return scene?.state ?? "idle";
      },
      get last() {
        return lastSitting;
      },
      play: (s: Sitting, o?: { quick?: boolean }) => scene?.play(s, o),
      skip: () => scene?.skip(),
      ...api,
    };
    return api;
  },
});
