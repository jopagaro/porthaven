import { describe, expect, it } from "vitest";
import { engine, startingCash } from "@lien/engine";
import { configFromCharter, type CharterHandoff } from "../src/game/charter";
import { SOLO } from "./helpers";

describe("the Charter Office's terms → a new game", () => {
  it("seats the player at s0 with the background, the rivals with their brains, and the house rules", () => {
    const spec = configFromCharter(SOLO);
    const c = spec.config;
    expect(c.seats.length).toBe(4);
    expect(c.seats[0]).toMatchObject({ kind: "human", name: "Test Magnate", background: "oldMoney", personality: null, ink: "#2f4f3a" });
    expect(c.seats.slice(1).map((s) => [s.kind, s.personality, s.name])).toEqual([
      ["ai", "ashgrove", "Baron Ashgrove"],
      ["ai", "vell", "Mrs. Vell"],
      ["ai", "corran", "“Lucky” Corran"],
    ]);
    expect(spec.ai).toEqual({
      s1: { personality: "ashgrove", difficulty: "normal" },
      s2: { personality: "vell", difficulty: "easy" },
      s3: { personality: "corran", difficulty: "hard" },
    });
    expect(c.instantVictories).toEqual(["mayor", "monopolist"]);
    expect(c.rules).toMatchObject({ mortgageRule: "modern", harbourmaster: true, bribery: true });
    expect(c.seed).toBe(24680);
    expect(new Set(c.seats.map((s) => s.ink)).size).toBe(4);
    // The engine pays the purse: ƒ2,000 for everyone, Old Money's ƒ1,000 on top.
    const st = engine.start(c).state;
    expect(st.ledger.cash.s0).toBe(startingCash("oldMoney"));
    expect(st.ledger.cash.s1).toBe(200_000);
  });

  it("reads title.html's other options", () => {
    const t: CharterHandoff = {
      ...SOLO,
      seats: 3,
      mortgageRule: "classic",
      chairs: [
        { chair: 2, kind: "ai", rival: "Widow Marchetti", difficulty: "Tycoon" },
        { chair: 3, kind: "ai", rival: "Widow Marchetti", difficulty: "Clerk" },
      ],
      bg: "rat",
      vices: ["gambler"],
      victory: { lastStanding: true, mayor: false, monopolist: true },
      seed: "not a number",
      rules: { clean: true },
    };
    const spec = configFromCharter(t);
    expect(spec.config.seats.length).toBe(3);
    expect(spec.config.seats[0]!.background).toBe("harbourRat");
    expect(spec.config.seats[0]!.vices).toEqual([]); // Clean City: no vices
    expect(spec.config.rules).toMatchObject({ mortgageRule: "classic", harbourmaster: false, bribery: false });
    expect(spec.config.instantVictories).toEqual(["monopolist"]);
    expect(spec.ai.s1).toEqual({ personality: "marchetti", difficulty: "master" });
    expect(spec.ai.s2!.personality).not.toBe("marchetti"); // one of each rival
    expect(typeof spec.config.seed).toBe("number");
    expect(() => engine.start(spec.config)).not.toThrow();
  });

  it("is deterministic for a seed, and falls back to the given seed when the charter has none", () => {
    expect(configFromCharter(SOLO)).toEqual(configFromCharter(SOLO));
    const { seed: _s, ...noSeed } = SOLO;
    expect(configFromCharter(noSeed, { fallbackSeed: 77 }).config.seed).toBe(77);
  });

  it("gives friends' chairs human seats (no backgrounds in multiplayer)", () => {
    const spec = configFromCharter({ ...SOLO, mode: "friends", chairs: [{ chair: 2, kind: "friend" }, ...SOLO.chairs.slice(1)] });
    expect(spec.config.seats.map((s) => s.kind)).toEqual(["human", "human", "ai", "ai"]);
    expect(spec.config.seats.every((s) => s.background === null)).toBe(true);
    expect(spec.ai.s1).toBeUndefined();
  });
});
