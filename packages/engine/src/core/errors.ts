/** Typed engine errors. Every illegal action throws an EngineError; state is left untouched. */

export type CoreErrorCode =
  | "UNKNOWN_ACTION"
  | "ILLEGAL_ACTION"
  | "INVALID_ARGUMENT"
  | "NOT_YOUR_TURN"
  | "WRONG_PHASE"
  | "PENDING_DECISION"
  | "INSUFFICIENT_FUNDS"
  | "INSUFFICIENT_HOLDINGS"
  | "UNKNOWN_ACCOUNT"
  | "SEAT_BANKRUPT"
  | "GAME_OVER"
  | "INVALID_CONFIG"
  | "INVARIANT_VIOLATION"
  | "DISPATCH_DEPTH";

/** Modules may add their own codes (convention: 'MODULE_REASON', e.g. 'PROPERTY_NOT_FOR_SALE'). */
export type EngineErrorCode = CoreErrorCode | (string & {});

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly details: Record<string, unknown> | null;

  constructor(code: EngineErrorCode, message: string, details: Record<string, unknown> | null = null) {
    super(`[${code}] ${message}`);
    this.name = "EngineError";
    this.code = code;
    this.details = details;
  }
}

export function fail(code: EngineErrorCode, message: string, details: Record<string, unknown> | null = null): never {
  throw new EngineError(code, message, details);
}

export function isEngineError(e: unknown): e is EngineError {
  return e instanceof EngineError;
}
