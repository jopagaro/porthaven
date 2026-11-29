/**
 * Rules editions in a local game (LocalSource: solo, and the Continue slot it loads). The family's room save from
 * before the audit-rule change (packages/server/test/fixtures/family-MPVC-q3-t46.json) loads under edition 1 and
 * matches its hash; saving it again keeps `rulesVersion: 1`. A new game carries the current edition.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CURRENT_RULES_VERSION, replaySave, stateHash } from "@lien/server/browser";
import { engine } from "@lien/engine";
import { localSource, soloSpec } from "./helpers";
import type { LocalSaveFile } from "../src/source/types";

const familyFile = join(dirname(fileURLToPath(import.meta.url)), "../../server/test/fixtures/family-MPVC-q3-t46.json");

describe("rules editions (local games)", () => {
  it("loads the family's save under its own edition, matching its hash, and saves it with that edition", async () => {
    const save = JSON.parse(readFileSync(familyFile, "utf8")) as LocalSaveFile;
    expect(save.config.rulesVersion).toBeUndefined();
    const { source, host } = localSource();
    await source.load(save);
    expect(host.core.state!.config.rulesVersion).toBe(1);
    expect(source.view!.version).toBe(save.actions.length);
    const again = await source.save();
    expect(again.config.rulesVersion).toBe(1);
    expect(again.stateHash).toBe(stateHash(host.core.state!));
    // the Continue slot's round trip: the new save loads as it is
    const back = replaySave(engine, JSON.parse(JSON.stringify(again)));
    expect(stateHash(back.state)).toBe(again.stateHash);
    source.close();
  });

  it("a new game carries the current edition into its config and its saves", async () => {
    const { source, host } = localSource();
    await source.start(soloSpec());
    expect(host.core.state!.config.rulesVersion).toBe(CURRENT_RULES_VERSION);
    expect((await source.save()).config.rulesVersion).toBe(CURRENT_RULES_VERSION);
    source.close();
  });
});
