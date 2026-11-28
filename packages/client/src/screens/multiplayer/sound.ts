/** audio.js's one-shot sounds (docs/audio/audio.js, loaded by play.html as window.PorthavenAudio). Silent without it. */
export function sfx(name: string, opts?: Record<string, unknown>): void {
  try {
    window.PorthavenAudio?.sfx(name, opts);
  } catch {
    /* no audio: fine */
  }
}
