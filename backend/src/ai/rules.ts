/** Deterministic explanation used when no language model is available. Clearly labelled as non-AI. */
import { formatScore } from '../../../shared/analysis/evaluation.ts';
import type { PositionFeatures, SideFeatures } from '../../../shared/analysis/features.ts';
import type { AnalysisResult, Explanation } from '../../../shared/types.ts';

type L = 'hu' | 'en';

export function ruleExplanation(r: AnalysisResult, f: PositionFeatures, language: L, notice: string | null): Explanation {
  const t = (hu: string, en: string) => (language === 'hu' ? hu : en);
  const sides: [string, SideFeatures][] = [[t('Világos', 'White'), f.white], [t('Sötét', 'Black'), f.black]];
  const best = r.lines[0];
  const toMove = f.sideToMove === 'w' ? t('Világos', 'White') : t('Sötét', 'Black');

  let summary: string;
  if (r.terminal) {
    summary = r.terminal === 'checkmate'
      ? t(`Matt: ${toMove} nem tud védekezni.`, `Checkmate: ${toMove} has no defence.`)
      : t('A játszma ezen állásban döntetlen.', 'The position is a draw.');
  } else if (best) {
    const s = best.score;
    const who = s.value > 0 ? t('Világos', 'White') : t('Sötét', 'Black');
    const verdict =
      s.type === 'mate' ? t(`${who} mattot adhat ${Math.abs(s.value)} lépésben.`, `${who} mates in ${Math.abs(s.value)}.`)
      : Math.abs(s.value) < 30 ? t('Az állás kiegyenlített.', 'The position is balanced.')
      : Math.abs(s.value) < 100 ? t(`${who} enyhe előnyben van.`, `${who} is slightly better.`)
      : Math.abs(s.value) < 250 ? t(`${who} egyértelmű előnyben van.`, `${who} is clearly better.`)
      : t(`${who} döntő előnyben van.`, `${who} is winning.`);
    summary = `${verdict} ${t('Motorértékelés', 'Engine score')}: ${formatScore(s)}. ${toMove} ${t('lép, a motor javaslata', 'to move, engine choice')}: ${best.san[0]}.`;
  } else summary = t('Nincs motorváltozat.', 'No engine line available.');

  const strategy: string[] = [];
  const d = f.materialBalance;
  strategy.push(d === 0 ? t('Az anyagi egyensúly kiegyenlített.', 'Material is level.')
    : t(`${d > 0 ? 'Világosnak' : 'Sötétnek'} ${Math.abs(d)} gyalogegységnyi anyagi többlete van.`, `${d > 0 ? 'White' : 'Black'} is ${Math.abs(d)} pawn units up.`));
  if (Math.abs(f.white.mobility - f.black.mobility) >= 6) {
    const w = f.white.mobility > f.black.mobility;
    strategy.push(t(`${w ? 'Világos' : 'Sötét'} figurái aktívabbak.`, `${w ? 'White' : 'Black'} has the more active pieces.`));
  }
  for (const [name, s] of sides) {
    if (s.bishopPair) strategy.push(t(`${name}: futópár.`, `${name}: bishop pair.`));
    if (f.phase === 'opening' && s.undevelopedMinors.length) {
      strategy.push(t(`${name} még nem fejlesztette ki: ${s.undevelopedMinors.join(', ')}.`, `${name} still to develop: ${s.undevelopedMinors.length} minor piece(s).`));
    }
  }

  const tactics: string[] = [];
  if (f.inCheck) tactics.push(t(`${toMove} sakkban áll.`, `${toMove} is in check.`));
  if (f.forks.length) tactics.push(t(`Villa-lehetőség: ${f.forks.slice(0, 2).join('; ')}.`, `Fork chances: ${f.forks.slice(0, 2).map((x) => x.split(' ')[0]).join(', ')}.`));
  const squares = (list: string[]) => list.map((x) => x.split(' ').at(-1)).join(', ');
  for (const [name, s] of sides) {
    if (s.hangingPieces.length) tactics.push(t(`${name} anyagot veszíthet: ${s.hangingPieces.join(', ')}.`, `${name} can lose material on ${squares(s.hangingPieces)}.`));
    if (s.pinnedPieces.length) tactics.push(t(`${name} kötött figurái: ${s.pinnedPieces.join(', ')}.`, `${name} pinned pieces on ${squares(s.pinnedPieces)}.`));
  }

  const kingSafety = sides.map(([name, s]) =>
    t(`${name} királya (${s.king.square}): ${s.king.shieldPawns}/3 pajzsgyalog, ${s.king.attackedZoneSquares} támadott mező a közelében.`,
      `${name} king (${s.king.square}): ${s.king.shieldPawns}/3 shield pawns, ${s.king.attackedZoneSquares} attacked squares nearby.`)).join(' ');

  const weaknesses: string[] = [];
  for (const [name, s] of sides) {
    if (s.isolatedPawns.length) weaknesses.push(t(`${name} izolált gyalogjai: ${s.isolatedPawns.join(', ')}.`, `${name} isolated pawns: ${s.isolatedPawns.join(', ')}.`));
    if (s.doubledPawns.length) weaknesses.push(t(`${name} duplagyalogjai: ${s.doubledPawns.join(', ')}.`, `${name} doubled pawns: ${s.doubledPawns.join(', ')}.`));
    if (f.phase === 'middlegame' && s.weakSquares.length) weaknesses.push(t(`${name} gyenge mezői: ${s.weakSquares.slice(0, 4).join(', ')}.`, `${name} weak squares: ${s.weakSquares.slice(0, 4).join(', ')}.`));
  }

  const plans = r.lines.slice(0, 3).map((l) => `${l.rank}. ${l.san.slice(0, 6).join(' ')} (${formatScore(l.score)})`);
  for (const [name, s] of sides) {
    if (s.passedPawns.length) plans.push(t(`${name} szabadgyalogja (${s.passedPawns.join(', ')}) előretolható célpont.`, `${name} can push the passed pawn (${s.passedPawns.join(', ')}).`));
  }

  const m = r.lastMove;
  const mistake = m && ['inaccuracy', 'mistake', 'blunder'].includes(m.classification)
    ? t(`${m.san}: ${m.reason}`, `${m.san} lost ${m.winLoss}% winning chance; ${m.bestSan} was better.`)
    : '';
  return { source: 'rules', model: null, language, summary, strategy, tactics, kingSafety, weaknesses, plans, mistake, notice };
}
