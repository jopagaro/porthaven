/**
 * play.html's entry: boots the game.
 *
 *   play.html#new        a new game from the charter title.html's Begin button left in "ll.save"
 *   play.html#continue   the Continue slot ("ll.continue"); a new game from the charter if there is none
 *   play.html            the Continue slot if there is one, else a new game (the default charter)
 *   ?debug               show the clerk's debug desk even when the real screens are there
 *
 * A LAN game (src/screens/multiplayer/entry.ts) boots from a RoomSource instead, for every seat:
 *   play.html#host       the Mac app hosts: host_start, a room with the Charter Office's terms (ll.table), the lobby
 *   play.html?join=QPLM  join table QPLM (typed on the title's Friends screen, or a /join/QPLM link); after a reload
 *                        back to the chair this window holds (ll.room)
 *   play.html#room       back to the remembered room (the title's Rejoin plaque)
 * The lobby runs until the game begins with this window seated; then the same screens play on the room.
 */
import { configFromCharter, randomSeed, type CharterHandoff } from "./game/charter";
import { Game } from "./game/game";
import { mountDebugDesk } from "./game/debug";
import { setAnimations } from "./game/motion";
import { bakeTextures } from "./game/textures";
import { loadSettings } from "./game/settings";
import { readCharter, readContinue } from "./game/saves";
import { LocalSource, type WorkerLike } from "./source/local";
import type { LocalSaveFile } from "./source/types";
import { roomRequest, runLobby, startRoomGame } from "./screens/multiplayer/entry";

// Every screen folder registers itself on import (src/screens/<id>/index.ts).
import.meta.glob("./screens/*/index.ts", { eager: true });

/** The charter for a visit straight to play.html: three rivals at Broker, under the current edition's two wins (Mayor, or the last solvent). */
export const DEFAULT_CHARTER: CharterHandoff = {
  mode: "solo",
  seats: 4,
  mortgageRule: "modern",
  chairs: [
    { chair: 2, kind: "ai", rival: "Baron Ashgrove", difficulty: "Broker" },
    { chair: 3, kind: "ai", rival: "Mrs. Vell", difficulty: "Broker" },
    { chair: 4, kind: "ai", rival: "“Lucky” Corran", difficulty: "Broker" },
  ],
  bg: "self",
  perks: [],
  vices: [],
  victory: { lastStanding: true, mayor: true, monopolist: false },
  name: "A. Magnate",
  ink: 0,
  rules: { harbour: true, bribery: true, mortgage: false, clean: false },
};

async function makeWorker(): Promise<WorkerLike | undefined> {
  if (typeof Worker !== "undefined") return undefined; // LocalSource's default module worker
  const { inProcessWorker } = await import("./source/inprocess");
  return inProcessWorker();
}

/** A LAN game: the lobby, then the Game on the room's source. False when the address asks for no room. */
async function bootRoom(stage: HTMLElement, debug: boolean): Promise<boolean> {
  const req = roomRequest(location);
  if (!req) return false;
  document.documentElement.dataset.game = "lobby";
  const source = await runLobby(stage, req);
  if (!source) {
    location.href = "index.html";
    return true;
  }
  const game = startRoomGame({ stage, source });
  setTimeout(() => void bakeTextures(), 300);
  if (debug || !game.screens.has("board")) mountDebugDesk(game, stage);
  (window as unknown as { __game: Game }).__game = game;
  document.documentElement.dataset.game = "ready";
  return true;
}

async function boot(): Promise<void> {
  const stage = document.getElementById("stage")!;
  // animations off (the default) from the first frame, the lobby included
  setAnimations(loadSettings().animations === "on");
  const hash = location.hash.replace(/^#/, "");
  const debug = new URLSearchParams(location.search).has("debug");
  if (await bootRoom(stage, debug)) return;
  const worker = await makeWorker();
  const source = new LocalSource(worker ? { worker, paced: true } : { paced: true });
  const game = new Game({ stage, source });
  game.start();
  // the Book's leather as a bitmap, after the first frames (game/textures.ts)
  setTimeout(() => void bakeTextures(), 300);
  if (debug || !game.screens.has("board")) mountDebugDesk(game, stage);
  (window as unknown as { __game: Game }).__game = game;

  const cont: LocalSaveFile | null = hash === "new" ? null : readContinue();
  let loaded = false;
  if (cont) {
    try {
      await source.load(cont);
      loaded = true;
    } catch (e) {
      game.bus.emit("notice", { text: `The saved game could not be continued (${e instanceof Error ? e.message : String(e)}); a new game is dealt.`, kind: "error" });
    }
  }
  if (!loaded) {
    const charter = readCharter<CharterHandoff>();
    const terms = charter && Array.isArray(charter.chairs) ? charter : DEFAULT_CHARTER;
    await source.start(configFromCharter(terms, { fallbackSeed: randomSeed() }));
  }
  // A reload continues the game instead of dealing a new one.
  if (hash) history.replaceState(null, "", location.pathname + location.search);
  document.documentElement.dataset.game = "ready";
}

boot().catch((e) => {
  console.error(e);
  document.documentElement.dataset.game = "error";
  document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;left:16px;bottom:16px;color:#efe6cf;background:#2b2a26;padding:12px">The game could not start: ${String(e instanceof Error ? e.message : e)}</pre>`);
});
