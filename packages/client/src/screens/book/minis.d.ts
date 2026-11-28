/** The Book's pixel miniatures (minis.js): the city's lot sprites on their plinths, copied from the board's world engine. */
import type { MiniSprite } from "./binding.js";
export interface Minis {
  lotMini(square: number, o?: { level?: number; ownColor?: string | null; season?: string; cond?: string; build?: boolean }): MiniSprite | null;
}
export function createMinis(): Minis;
