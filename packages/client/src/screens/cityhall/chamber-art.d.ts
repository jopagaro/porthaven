/** The council chamber's pixel art (chamber-art.js, ported from docs/ui/council.html). Typed loosely: it is the mock-up's code. */
export interface ChamberSeat {
  id: string;
  x: number;
  row: number;
  mayor?: boolean;
  look: Record<string, unknown>;
  vote?: unknown;
  raise?: number;
  raiseTo?: number | null;
  gavel?: number;
  hy?: number;
  [k: string]: unknown;
}
export function createChamber(
  canvas: HTMLCanvasElement,
  seats: ChamberSeat[],
): { seats: ChamberSeat[]; byId: Record<string, ChamberSeat>; setClock(min: number): void; draw(): void; start(): void; stop(): void };
