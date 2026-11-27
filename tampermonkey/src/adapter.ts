/**
 * The only module that knows Chess.com's markup. If the site changes, fix it here.
 * It reads the board; it never clicks, drags or draws on it.
 */
import { boardToPlacement, type Piece } from '../../shared/chess/index.ts';

export const BOARD_SELECTOR = 'wc-chess-board, chess-board';

export interface BoardReading {
  placement: string;
  /** Squares highlighted by the site (normally the last move). */
  highlights: number[];
}

const squareOf = (el: Element): number => {
  const m = /(?:^|\s)square-([1-8])([1-8])(?:\s|$)/.exec(el.getAttribute('class') ?? '');
  return m ? (Number(m[2]) - 1) * 8 + (Number(m[1]) - 1) : -1;
};

export function findBoard(doc: Document): Element | null {
  return doc.querySelector(BOARD_SELECTOR);
}

/** Returns null while the board is mid-animation, being dragged or not recognised. */
export function readBoard(board: Element): BoardReading | null {
  const pieces: (Piece | null)[] = new Array(64).fill(null);
  let count = 0;
  for (const el of board.querySelectorAll('.piece')) {
    if (el.classList.contains('dragging') || el.classList.contains('ghost')) return null;
    const code = [...el.classList].find((c) => /^[wb][pnbrqk]$/.test(c));
    const square = squareOf(el);
    if (!code || square < 0 || pieces[square]) return null;
    pieces[square] = (code[0] === 'w' ? code[1]!.toUpperCase() : code[1]!) as Piece;
    count++;
  }
  if (count < 2) return null;
  const highlights = [...board.querySelectorAll('.highlight')].map(squareOf).filter((s) => s >= 0);
  return { placement: boardToPlacement(pieces), highlights };
}
