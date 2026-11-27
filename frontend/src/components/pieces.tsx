/** Original minimalist piece set drawn for NEXUS (45 x 45 grid). */
import { type Piece, colorOf, typeOf } from '../../../shared/chess/index.ts';

const BASE = 'M11 39h23v-4H11z';
const SHAPES: Record<string, string> = {
  p: `M22.5 9a6 6 0 0 0-3.6 10.8L16 23h3.4c0 5-2.4 8.6-5.9 12h18c-3.5-3.4-5.9-7-5.9-12H29l-2.9-3.2A6 6 0 0 0 22.5 9Z ${BASE}`,
  r: `M12 9h5v4h3.5V9h4v4H28V9h5v9l-4 3v10l3 4H13l3-4V21l-4-3Z ${BASE}`,
  n: `M14 35c0-8 8-10 8-16l-6 4-4-3 5-8 5-2 1-4 3.5 4C32 13 34 21 32 35Z ${BASE}`,
  b: `M22.5 5a2.8 2.8 0 0 1 1.7 5C29 13 31 17 31 21c0 3-1.600 5.500-4 7l2 7H16l2-7c-2.400-1.500-4-4-4-7 0-4 2-8 6.800-11a2.800 2.800 0 0 1 1.700-5Z ${BASE}`,
  q: `M9 14l6.500 8L18 9l4.500 12L27 9l2.500 13L36 14l-4 21H13Z ${BASE} M9 11.500a2.500 2.500 0 1 0 .01 0ZM18 6a2.500 2.500 0 1 0 .01 0ZM27 6a2.500 2.500 0 1 0 .01 0ZM36 11.500a2.500 2.500 0 1 0 .01 0Z`,
  k: `M21 4h3v3.500h3.500v3H24V15c3-2.500 10-2 10 5 0 5-4 7-5 9l2 6H14l2-6c-1-2-5-4-5-9 0-7 7-7.500 10-5v-4.500h-3.500v-3H21Z ${BASE}`,
};

export function PieceIcon({ piece }: { piece: Piece }) {
  const white = colorOf(piece) === 'w';
  return (
    <svg viewBox="0 0 45 45" className="pointer-events-none size-full drop-shadow-[0_2px_2px_rgba(0,0,0,.45)]" aria-hidden>
      <path d={SHAPES[typeOf(piece)]} fill={white ? '#fff' : '#0a0a0a'} stroke={white ? '#0a0a0a' : '#ededed'} strokeWidth={white ? 1.4 : 1.1} strokeLinejoin="round" />
    </svg>
  );
}
