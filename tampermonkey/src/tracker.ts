/** Rebuilds a complete FEN from successive piece placements. */
import {
  START_FEN, type Color, applyMove, boardToPlacement, colorOf, legalMoves, moveToUci, other,
  parseFen, placementToBoard, toFen,
} from '../../shared/chess/index.ts';

/**
 * exact    – derived from the start position through legal moves
 * inferred – side to move deduced from the highlighted last move
 * assumed  – side to move could not be determined (the user can switch it)
 * manual   – chosen by the user
 */
export type Confidence = 'exact' | 'inferred' | 'assumed' | 'manual';

export interface Tracked {
  fen: string;
  confidence: Confidence;
  previous?: { fen: string; move: string };
}

const START = START_FEN.split(' ')[0]!;

export class PositionTracker {
  current: Tracked | null = null;
  private seen = new Map<string, Tracked>();

  /** Returns the new position, or null if nothing changed or the placement is not a legal position. */
  update(placement: string, highlights: number[] = []): Tracked | null {
    if (this.current?.fen.startsWith(placement + ' ')) return null;
    const next =
      (placement === START ? { fen: START_FEN, confidence: 'exact' as const } : null) ??
      this.follow(placement) ?? this.seen.get(placement) ?? this.infer(placement, highlights);
    if (!next) return null;
    return this.remember(next);
  }

  setTurn(turn: Color): Tracked | null {
    if (!this.current) return null;
    const placement = this.current.fen.split(' ')[0]!;
    const built = build(placement, turn);
    return built ? this.remember({ fen: built, confidence: 'manual' }) : null;
  }

  reset(): void {
    this.current = null;
    this.seen.clear();
  }

  private remember(t: Tracked): Tracked {
    const placement = t.fen.split(' ')[0]!;
    this.seen.delete(placement);
    this.seen.set(placement, t);
    if (this.seen.size > 600) this.seen.delete(this.seen.keys().next().value!);
    this.current = t;
    return t;
  }

  /** Looks for one or two legal moves leading from the current position. */
  private follow(placement: string): Tracked | null {
    if (!this.current) return null;
    const start = parseFen(this.current.fen);
    const confidence = this.current.confidence === 'assumed' ? 'inferred' : this.current.confidence;
    const first = legalMoves(start);
    for (const m of first) {
      const pos = applyMove(start, m);
      if (boardToPlacement(pos.board) === placement) {
        return { fen: toFen(pos), confidence, previous: { fen: this.current.fen, move: moveToUci(m) } };
      }
    }
    for (const m of first) {
      const mid = applyMove(start, m);
      for (const reply of legalMoves(mid)) {
        const pos = applyMove(mid, reply);
        if (boardToPlacement(pos.board) === placement) {
          return { fen: toFen(pos), confidence, previous: { fen: toFen(mid), move: moveToUci(reply) } };
        }
      }
    }
    return null;
  }

  private infer(placement: string, highlights: number[]): Tracked | null {
    const board = placementToBoard(placement);
    const moved = highlights.map((s) => board[s]).filter(Boolean);
    const guess: Color = moved.length === 1 ? other(colorOf(moved[0]!)) : 'w';
    const fen = build(placement, guess);
    if (fen) return { fen, confidence: moved.length === 1 ? 'inferred' : 'assumed' };
    const alternative = build(placement, other(guess)); // only one side to move is legal
    return alternative ? { fen: alternative, confidence: 'inferred' } : null;
  }
}

function build(placement: string, turn: Color): string | null {
  try {
    // parseFen drops castling rights that do not match the piece positions.
    return toFen(parseFen(`${placement} ${turn} KQkq - 0 1`));
  } catch {
    return null;
  }
}
