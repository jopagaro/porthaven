/**
 * Money on screen. The engine keeps integer cents; the screens show florins with ƒ.
 * Display only: no rule is computed here.
 */
const GROUP = /\B(?=(\d{3})+(?!\d))/g;

/** 123456 → "ƒ1,234.56"; whole florins drop the pence: 200000 → "ƒ2,000". Negative: "−ƒ50". */
export function florins(cents: number, opts: { pence?: "auto" | "always" | "never" } = {}): string {
  const c = Math.trunc(cents);
  const neg = c < 0;
  const a = Math.abs(c);
  const whole = Math.floor(a / 100);
  const pence = a % 100;
  const mode = opts.pence ?? "auto";
  const showPence = mode === "always" || (mode === "auto" && pence !== 0);
  const body = String(whole).replace(GROUP, ",") + (showPence ? "." + String(pence).padStart(2, "0") : "");
  return (neg ? "−" : "") + "ƒ" + body;
}
