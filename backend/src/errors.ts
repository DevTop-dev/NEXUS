import { AbortedError, EngineError } from '../../chess-engine/engine.ts';
import { QueueFullError } from '../../chess-engine/pool.ts';
import { FenError, PgnError } from '../../shared/chess/index.ts';
import type { ErrorCode } from '../../shared/protocol.ts';

export class AppError extends Error {
  code: ErrorCode;
  status: number;
  constructor(code: ErrorCode, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Maps any thrown value to a client-safe error; internals are only logged. */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof FenError) return new AppError('INVALID_FEN', e.message);
  if (e instanceof PgnError) return new AppError('INVALID_PGN', e.message);
  if (e instanceof AbortedError) return new AppError('CANCELLED', 'Az elemzés megszakítva.', 409);
  if (e instanceof QueueFullError) return new AppError('QUEUE_FULL', 'Az elemzési sor megtelt.', 429);
  if (e instanceof EngineError) return new AppError('ENGINE_ERROR', `Motorhiba: ${e.message}`, 503);
  console.error(e);
  return new AppError('INTERNAL', 'Belső hiba történt.', 500);
}
