/** The city board (city.js, ported from docs/ingame.html). Typed loosely: it is the mock-up's art code. */
export interface CityHooks {
  /** The engine's 40 squares: kind, name, list price, deck (the board's printed facts). */
  board: Array<{ kind: string; name: string; price: number; deck?: string }>;
  florins(cents: number): string;
  onPrimary(phase: "roll" | "end"): void;
  onChip(seatIndex: number, el: HTMLElement): void;
  canOffer(seatIndex: number): boolean;
  offer(seatIndex: number, square: number | null, opener: HTMLElement): void;
  openBook(opener: HTMLElement): void;
  openPost(opener: HTMLElement): void;
  openBourse(opener: HTMLElement): void;
  openMenu(opener: HTMLElement): void;
  panelOpen(): boolean;
  /** Put aside the top panel if it is a card the player may close (not a decision); true when nothing is left open. */
  yieldPanel?(): boolean;
  busy(): boolean;
  seen(ev: CityEvent): void;
  eventFacts(ev: CityEvent): { line: string; facts: string[] };
  eventLines(ev: CityEvent): Array<{ action: unknown; label: string; cost?: number; hint?: string; available?: boolean; reason?: string | null }>;
  propose(action: unknown): Promise<{ ok: boolean; message?: string }>;
  /** Edition 3: the street card as a crisis card (its answers' rows, their Docket lines, the closing key's word), or null. */
  crisisCard?(ev: CityEvent): { close: string; html: string; lines: Array<{ action: unknown; label: string; hint?: string; available?: boolean; reason?: string | null; phone?: unknown }> } | null;
  /** Edition 3: the street card's telephone key (pre-filled with the lot or ward), or null. */
  phoneFor?(ev: CityEvent): { label: string; tag: string; d: string; arg: unknown } | null;
  /** Edition 3: open the telephone in place, pre-filled. */
  phone?(arg: unknown, opener: HTMLElement): void;
  streetOpened(el: HTMLElement): void;
  streetClosed(el: HTMLElement): void;
}

export interface CityEvent {
  id: string;
  type: string;
  sq: number;
  ward: number;
  seen?: boolean;
  [k: string]: unknown;
}

export interface CitySeat {
  id: string;
  name: string;
  short: string;
  ink: string;
  portrait: string | null;
  cash: number;
  grade: string;
  gone: boolean;
  pos: number;
}

export interface CityModel {
  me: number;
  active: number;
  seats: CitySeat[];
  /** Ownable squares: owner seat index (-1 the city has it unsold; seats.length = another holder), level, mortgaged, building. */
  lots: Record<number, { own: number; lv: number; mort: boolean; build: boolean }>;
  quarterOfYear: number;
  year: number;
  round: number;
  rounds: number;
  baseBp: number;
  wardCond: string[];
  events: CityEvent[];
  unread: number;
  quotes: Array<{ sym: string; px: number; chg: number; own?: boolean }>;
}

export interface AnimOpts {
  speed?: number;
  instant?: boolean;
  follow?: boolean;
  fast?: boolean;
  /** Walk even with animations off (the player asked to see the token move). */
  force?: boolean;
  /** Milliseconds a square (long moves take 60% of it). */
  step?: number;
}

export interface City {
  boot(m: CityModel): void;
  sync(m: CityModel, opt?: { keepCash?: boolean; animate?: boolean }): void;
  readonly booted: boolean;
  setPrompt(html: string, phase: string | null, o?: Record<string, unknown>): void;
  quiet(on: boolean): void;
  /** End Turn pressed, the answer not yet shown: the key stays seated with busy dots and takes no second press. */
  pending(on: boolean, html?: string): void;
  readonly pendingKey: boolean;
  /** Set the dice plate's two reels to a and b (spun with animations on). who: a rival's name; spin false: at once; sound false: silent. */
  throwDice(a: number, b: number, o?: { who?: string | undefined; spin?: boolean; sound?: boolean }): Promise<void>;
  /** The dice plate keeps the latest throw; this only puts out the table's spotlight. */
  clearDice(now?: boolean): void;
  walk(k: number, from: number, steps: number, o?: AnimOpts): Promise<void>;
  finishWalk(): void;
  /** Animations off: put seat k's token down on square sq at once and mark where it landed (a still diamond). */
  putDown(k: number, sq: number): void;
  /** Animations off: the camera stays unless square sq is out of sight, then it cuts home. (On: glides home.) */
  reveal(sq: number): void;
  readonly walking: boolean;
  moneyIn(k: number, cents: number, from: [number, number], quick?: boolean): void;
  moneyOut(k: number, cents: number, to: [number, number], quick?: boolean): void;
  adjustCash(k: number, delta: number): void;
  chipPt(k: number): [number, number];
  lotStagePt(sq: number): [number, number];
  cashPt(): [number, number];
  slip(html: string, ms?: number): void;
  setLot(sq: number, lot: { own: number; lv: number; mort: boolean; build: boolean }, o?: { flag?: boolean; build?: boolean }): void;
  sfx: Record<string, (...a: unknown[]) => unknown>;
  snd(name: string, o?: Record<string, unknown>): unknown;
  room(fn: () => void): void;
  focusLot(sq: number): void;
  unfocus(): void;
  readonly framed: number;
  camHome(ms?: number): void;
  flyTo(sq: number): void;
  follow(k: number | null): void;
  setActive(k: number): void;
  readonly streetOpen: boolean;
  exitStreet(): void;
  enterStreet(id: string): void;
  /** For the play-through's diagnostics. */
  streetState(): Record<string, unknown>;
  debug: Record<string, unknown>;
}

export function createCity(hooks: CityHooks): City;
