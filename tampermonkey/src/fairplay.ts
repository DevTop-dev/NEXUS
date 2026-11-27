/**
 * Fair-play guard. Fails closed: analysis is possible only on the analysis board,
 * and only while no tab shows a game that is not provably finished.
 */
import { FAIRPLAY_TTL_MS } from '../../shared/constants.ts';

export type PageState =
  | { mode: 'analysis' }
  | { mode: 'playing'; reason: string } // this tab shows a possibly ongoing game
  | { mode: 'inactive' };

const ANALYSIS = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?analysis(?:\/|$)/i;
const STORED_GAME = /\/analysis\/game\/(?:live|daily)\//i;
const PLAY = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:play|game|live|daily|puzzles|practice|variants)(?:\/|$)/i;
const RESULT_CONTAINERS = '.game-result, .result-row, [data-cy="game-result"], .game-over-modal-content';
const RESULT = /(?:^|\s)(?:1\s?-\s?0|0\s?-\s?1|½\s?-\s?½|1\/2\s?-\s?1\/2)(?:\s|$)/;

/** True only when the page positively shows a final result. */
export function showsFinishedGame(doc: ParentNode): boolean {
  return [...doc.querySelectorAll(RESULT_CONTAINERS)].some((el) => RESULT.test((el.textContent ?? '').trim()));
}

export function assessPage(path: string, doc: ParentNode): PageState {
  if (ANALYSIS.test(path)) {
    if (STORED_GAME.test(path) && !showsFinishedGame(doc)) {
      return { mode: 'playing', reason: 'A játszma befejezése nem igazolható (nincs végeredmény az oldalon).' };
    }
    return { mode: 'analysis' };
  }
  if (PLAY.test(path)) {
    // Puzzles and practice are scored play as well, so they never count as finished.
    const finishable = /\/(?:game|live|daily)(?:\/|$)/i.test(path);
    if (finishable && showsFinishedGame(doc)) return { mode: 'inactive' };
    return { mode: 'playing', reason: 'Játék- vagy feladványoldal van nyitva.' };
  }
  return { mode: 'inactive' };
}

const PREFIX = 'nexus.fp.';
const RELEASED = 'nexus.fpr.';

/** Cross-tab lock registry kept in Tampermonkey storage. */
export class TabLocks {
  readonly holder: string;
  constructor(holder: string = crypto.randomUUID()) {
    this.holder = holder;
  }
  set(active: boolean, now = Date.now()): void {
    if (active) {
      GM_deleteValue(RELEASED + this.holder);
      GM_setValue(PREFIX + this.holder, now + FAIRPLAY_TTL_MS);
    } else {
      GM_deleteValue(PREFIX + this.holder);
      GM_setValue(RELEASED + this.holder, now);
    }
  }
  /**
   * Holders that released their lock. A request sent while a page is closing can be lost,
   * so whichever tab is still alive repeats the release to the server.
   */
  takeReleased(): string[] {
    const holders = GM_listValues().filter((k) => k.startsWith(RELEASED));
    for (const key of holders) GM_deleteValue(key);
    return holders.map((k) => k.slice(RELEASED.length));
  }
  any(now = Date.now()): boolean {
    let locked = false;
    for (const key of GM_listValues()) {
      if (!key.startsWith(PREFIX)) continue;
      if (GM_getValue(key, 0) > now) locked = true;
      else GM_deleteValue(key);
    }
    return locked;
  }
}
