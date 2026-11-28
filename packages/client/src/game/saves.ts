/**
 * Saves. The file is the LAN server's SaveFile (config + action log + state hash),
 * plus the solo rivals' brains (`ai`). Loading replays the log through the engine and
 * checks the hash (the worker does that: LocalSource.load).
 *
 * One "Continue" slot lives in localStorage ("ll.continue"); the player can also
 * export the file and import it again. The slot is written at each quarter end
 * (LocalSource autosaves) and on quit.
 *
 * title.html keeps its own small record under "ll.save" (the charter terms, the
 * name, and the quarter and year its Continue plaque shows). touchTitleRecord()
 * keeps that record's quarter and year in step with the real save.
 */
import type { SeatId } from "@lien/engine";
import type { LocalSaveFile } from "../source/types";

export const CONTINUE_KEY = "ll.continue";
export const TITLE_KEY = "ll.save";

interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function storage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Throws unless `v` looks like a Lien & Ledger save (the hash is checked on load, by replaying). */
export function parseSave(v: unknown): LocalSaveFile {
  const o = (typeof v === "string" ? JSON.parse(v) : v) as Partial<LocalSaveFile> | null;
  if (!o || typeof o !== "object") throw new Error("not a save file");
  if (o.format !== "lien-ledger-save" || o.version !== 1) throw new Error("not a Lien & Ledger save (format/version)");
  if (!o.config || !Array.isArray(o.config.seats) || !Array.isArray(o.actions)) throw new Error("the save has no config or action log");
  if (typeof o.stateHash !== "number") throw new Error("the save has no state hash");
  return o as LocalSaveFile;
}

export function writeContinue(save: LocalSaveFile, store: StorageLike | null = storage()): boolean {
  if (!store) return false;
  try {
    store.setItem(CONTINUE_KEY, JSON.stringify(save));
    touchTitleRecord(save, store);
    return true;
  } catch {
    return false; // full or blocked: the export still works
  }
}

export function readContinue(store: StorageLike | null = storage()): LocalSaveFile | null {
  if (!store) return null;
  try {
    const raw = store.getItem(CONTINUE_KEY);
    return raw ? parseSave(raw) : null;
  } catch {
    return null;
  }
}

/** The game is over (or abandoned): the title's Continue plaque goes dark. */
export function clearContinue(store: StorageLike | null = storage()): void {
  if (!store) return;
  try {
    store.removeItem(CONTINUE_KEY);
    store.removeItem(TITLE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** The charter title.html's Begin button left for us (null if none). */
export function readCharter<T = unknown>(store: StorageLike | null = storage()): T | null {
  if (!store) return null;
  try {
    const raw = store.getItem(TITLE_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** Keep title.html's "ll.save" record (its Continue plaque) showing the save's name, quarter and year. */
export function touchTitleRecord(save: LocalSaveFile, store: StorageLike | null = storage()): void {
  if (!store) return;
  try {
    const prev = readCharter<Record<string, unknown>>(store) ?? {};
    const me = save.seats.find((s) => s.claimed) ?? save.seats[0];
    const seatIdx = me ? Number((me.seat as SeatId).slice(1)) : 0;
    const name = save.config.seats[seatIdx]?.name ?? prev.name ?? "A. Magnate";
    // The plaque shows the engine's date (quarter of the year, year); older saves fall back to the absolute quarter.
    const q = save.clock?.quarterOfYear ?? save.quarter;
    const year = save.clock?.year ?? prev.year ?? 1;
    store.setItem(TITLE_KEY, JSON.stringify({ ...prev, name, q, year, savedAt: Date.parse(save.savedAt) || 0 }));
  } catch {
    /* the title record is a convenience */
  }
}

/** A file name for an exported save: lien-ledger-<name>-Q<n>.json */
export function saveFileName(save: LocalSaveFile): string {
  const me = save.seats.find((s) => s.claimed) ?? save.seats[0];
  const idx = me ? Number(me.seat.slice(1)) : 0;
  const who = (save.config.seats[idx]?.name ?? "magnate").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "magnate";
  return `lien-ledger-${who}-q${save.quarter}.json`;
}

/** Offer the save as a file download (the page's own Blob; nothing leaves the machine). */
export function exportSave(save: LocalSaveFile): void {
  const blob = new Blob([JSON.stringify(save, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = saveFileName(save);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Ask for a save file and parse it (rejects on cancel or a bad file). */
export function importSave(): Promise<LocalSaveFile> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    // WebKit (Safari, the Mac app) can collect a detached file input before the chooser returns, and its change event
    // never fires: keep it in the document, out of sight, until the chooser answers
    input.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0";
    input.setAttribute("aria-hidden", "true");
    input.tabIndex = -1;
    document.body.appendChild(input);
    const done = () => input.remove();
    input.addEventListener("cancel", () => {
      done();
      reject(new Error("no file chosen"));
    });
    input.onchange = async () => {
      const f = input.files?.[0];
      done();
      if (!f) return reject(new Error("no file chosen"));
      try {
        resolve(parseSave(await f.text()));
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    input.click();
  });
}
