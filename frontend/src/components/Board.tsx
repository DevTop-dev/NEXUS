import { useMemo, useState } from 'react';
import { legalMoves, moveToUci, parseSquare, placementToBoard, squareName, type Move, type Position } from '../../../shared/chess/index.ts';
import { cx } from '../ui.tsx';
import { PieceIcon } from './pieces.tsx';

const NAMES: Record<string, string> = { p: 'gyalog', n: 'huszár', b: 'futó', r: 'bástya', q: 'vezér', k: 'király' };

interface Props {
  /** Parsed position; without it the board is read-only and drawn from `placement`. */
  position?: Position | null;
  placement: string;
  flipped?: boolean;
  lastMove?: string | null;
  arrow?: string | null;
  onMove?: (uci: string) => void;
}

export function Board({ position, placement, flipped = false, lastMove, arrow, onMove }: Props) {
  const [selected, setSelected] = useState<{ square: number; key: string } | null>(null);
  const [promotion, setPromotion] = useState<{ moves: Move[]; key: string } | null>(null);
  const board = useMemo(() => placementToBoard(placement), [placement]);
  const moves = useMemo(() => (position && onMove ? legalMoves(position) : []), [position, onMove]);
  const from = selected?.key === placement ? selected.square : null;
  const targets = new Set(moves.filter((m) => m.from === from).map((m) => m.to));
  const marks = lastMove ? [parseSquare(lastMove.slice(0, 2)), parseSquare(lastMove.slice(2, 4))] : [];

  const xy = (s: number) => {
    const f = s % 8;
    const r = Math.floor(s / 8);
    return flipped ? { x: 7 - f, y: r } : { x: f, y: 7 - r };
  };
  const order = Array.from({ length: 64 }, (_, i) => {
    const x = i % 8;
    const y = Math.floor(i / 8);
    return flipped ? y * 8 + (7 - x) : (7 - y) * 8 + x;
  });

  const click = (s: number) => {
    if (!onMove) return;
    if (from !== null && targets.has(s)) {
      const options = moves.filter((m) => m.from === from && m.to === s);
      setSelected(null);
      if (options.length > 1) setPromotion({ moves: options, key: placement });
      else onMove(moveToUci(options[0]!));
    } else setSelected(moves.some((m) => m.from === s) && s !== from ? { square: s, key: placement } : null);
  };

  let line = null;
  if (arrow) {
    const a = xy(parseSquare(arrow.slice(0, 2)));
    const b = xy(parseSquare(arrow.slice(2, 4)));
    line = (
      <svg viewBox="0 0 8 8" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        <defs><marker id="head" viewBox="0 0 4 4" refX="2" refY="2" markerWidth="3" markerHeight="3" orient="auto"><path d="M0 0 4 2 0 4Z" fill="#fff" /></marker></defs>
        <line x1={a.x + 0.5} y1={a.y + 0.5} x2={b.x + 0.5} y2={b.y + 0.5} stroke="#000" strokeOpacity=".55" strokeWidth=".2" strokeLinecap="round" />
        <line x1={a.x + 0.5} y1={a.y + 0.5} x2={b.x + 0.5} y2={b.y + 0.5} stroke="#fff" strokeWidth=".1" strokeLinecap="round" markerEnd="url(#head)" />
      </svg>
    );
  }

  return (
    <div className="relative aspect-square w-full select-none overflow-hidden rounded-xl border border-line shadow-[0_30px_60px_-35px_rgba(255,255,255,.22)]">
      <div className="grid size-full grid-cols-8 grid-rows-8" role="grid" aria-label="Sakktábla">
        {order.map((s) => {
          const p = board[s];
          const light = ((s % 8) + Math.floor(s / 8)) % 2 === 1;
          const { x, y } = xy(s);
          return (
            <button
              key={s} type="button" data-square={squareName(s)} onClick={() => click(s)} tabIndex={onMove ? 0 : -1}
              aria-label={`${squareName(s)}${p ? ` ${p < 'a' ? 'világos' : 'sötét'} ${NAMES[p.toLowerCase()]}` : ''}`}
              className={cx('relative min-h-0 min-w-0 p-[4%]', light ? 'bg-[#b9b9b9]' : 'bg-[#5c5c5c]', from === s && 'shadow-[inset_0_0_0_3px_#fff]')}
            >
              {marks.includes(s) && <span className="absolute inset-0 border-2 border-white bg-white/25" />}
              {p && <span className="relative block size-full"><PieceIcon piece={p} /></span>}
              {targets.has(s) && <span className={cx('absolute rounded-full', p ? 'inset-[6%] border-[3px] border-black/60' : 'inset-[38%] bg-black/55')} />}
              {x === 0 && <span className="absolute left-0.5 top-0 text-[9px] font-semibold text-black/65">{squareName(s)[1]}</span>}
              {y === 7 && <span className="absolute bottom-0 right-0.5 text-[9px] font-semibold text-black/65">{squareName(s)[0]}</span>}
            </button>
          );
        })}
      </div>
      {line}
      {promotion?.key === placement && (
        <div className="glass absolute inset-0 flex items-center justify-center gap-2" role="dialog" aria-label="Átváltozás">
          {promotion.moves.map((m) => {
            const piece = (position!.turn === 'w' ? m.promotion!.toUpperCase() : m.promotion!) as never;
            return (
              <button key={m.promotion} type="button" aria-label={NAMES[m.promotion!]} className="size-16 rounded-xl border border-line bg-[#777] p-1"
                onClick={() => { setPromotion(null); onMove!(moveToUci(m)); }}>
                <PieceIcon piece={piece} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
