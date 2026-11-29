/**
 * The player's play settings (per machine): the rivals' pace and whether the desk animates. Kept in localStorage
 * under "ll.play"; a missing or blocked store gives the defaults.
 */
import type { Pace } from "./bus";

export type Animations = "off" | "on";

export interface PlaySettings {
  /** How the rivals' turns play: "normal" (watch them) or "fast". Space skips to your turn either way. */
  pace: Pace;
  /**
   * "off" (the default): nothing moves; every change is shown at once (no dice tumbling, no walking token, no page
   * turns, no sliding cards, no rolling figures; see game/motion.ts). "on": the desk's animations as designed.
   */
  animations: Animations;
}

const KEY = "ll.play";
export const DEFAULT_SETTINGS: PlaySettings = { pace: "normal", animations: "off" };

export function loadSettings(): PlaySettings {
  try {
    const raw = localStorage.getItem(KEY);
    const o = raw ? (JSON.parse(raw) as Partial<PlaySettings>) : {};
    return { pace: o.pace === "fast" ? "fast" : "normal", animations: o.animations === "on" ? "on" : "off" };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: PlaySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* settings are a convenience */
  }
}
