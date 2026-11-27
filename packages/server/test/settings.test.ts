/**
 * Room settings follow the game's rules: no game length, no time locks, optional
 * instant victories, and identical seats in multiplayer.
 */
import { describe, expect, it } from "vitest";
import { makeConfig } from "@lien/engine";
import { normaliseSettings } from "../src/room";
import type { RoomSettings } from "../src/protocol";

describe("normaliseSettings", () => {
  it("drops the retired game length, net-worth victory and guided-unlock settings", () => {
    const legacy = { seatCount: 4, length: "sprint", victory: "netWorth", rules: { guided: true, bribery: false } } as unknown as RoomSettings;
    const out = normaliseSettings(legacy) as Record<string, unknown>;
    expect(out.length).toBeUndefined();
    expect(out.victory).toBeUndefined();
    expect(out.rules).toEqual({ bribery: false });
  });

  it("keeps only known instant victories, in canonical order", () => {
    const out = normaliseSettings({ instantVictories: ["monopolist", "bogus" as never, "mayor"] });
    expect(out.instantVictories).toEqual(["mayor", "monopolist"]);
    expect(normaliseSettings({}).instantVictories).toBeUndefined();
  });

  it("a multiplayer config built from room seats has no backgrounds: everyone starts identical", () => {
    const cfg = makeConfig({
      seatCount: 3,
      seats: [
        { kind: "human", name: "Ada", background: "oldMoney" },
        { kind: "human", name: "Bo" },
        { kind: "ai", personality: "shark" },
      ],
    });
    expect(cfg.seats.map((s) => s.background)).toEqual([null, null, null]);
    expect(cfg.seats[2]!.personality).toBe("shark");
  });
});
