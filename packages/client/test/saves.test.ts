import { describe, expect, it } from "vitest";
import { CONTINUE_KEY, TITLE_KEY, clearContinue, parseSave, readContinue, saveFileName, writeContinue } from "../src/game/saves";
import type { LocalSaveFile } from "../src/source/types";
import { soloSpec } from "./helpers";
import { LocalCore } from "../src/source/core";

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}

describe("saves", () => {
  const core = new LocalCore({ emit: () => {}, now: () => "2026-11-27T12:00:00.000Z" });
  core.start(soloSpec());
  core.runAi();
  const save = core.save();

  it("the Continue slot round-trips and keeps title.html's plaque record in step", () => {
    const store = memStore();
    store.setItem(TITLE_KEY, JSON.stringify({ name: "Test Magnate", mode: "solo", q: 1, year: 1 }));
    expect(writeContinue(save, store)).toBe(true);
    expect(readContinue(store)).toEqual(save);
    const rec = JSON.parse(store.getItem(TITLE_KEY)!);
    expect(rec).toMatchObject({ name: "Test Magnate", mode: "solo", q: save.clock!.quarterOfYear, year: save.clock!.year });
    clearContinue(store);
    expect(store.getItem(CONTINUE_KEY)).toBeNull();
    expect(store.getItem(TITLE_KEY)).toBeNull();
  });

  it("refuses files that are not saves", () => {
    expect(() => parseSave("{}")).toThrow(/format/);
    expect(() => parseSave({ ...save, actions: undefined } as unknown as LocalSaveFile)).toThrow(/action log/);
    expect(parseSave(JSON.stringify(save)).stateHash).toBe(save.stateHash);
    expect(saveFileName(save)).toBe(`lien-ledger-test-magnate-q${save.quarter}.json`);
  });
});
