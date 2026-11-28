/**
 * The player's play settings (per machine): the rivals' pace. Kept in localStorage
 * under "ll.play"; a missing or blocked store gives the defaults.
 */
import type { Pace } from "./bus";

export interface PlaySettings {
  /** How the rivals' turns play: "normal" (watch them) or "fast". Space skips to your turn either way. */
  pace: Pace;
}

const KEY = "ll.play";
export const DEFAULT_SETTINGS: PlaySettings = { pace: "normal" };

export function loadSettings(): PlaySettings {
  try {
    const raw = localStorage.getItem(KEY);
    const o = raw ? (JSON.parse(raw) as Partial<PlaySettings>) : {};
    return { pace: o.pace === "fast" ? "fast" : "normal" };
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
