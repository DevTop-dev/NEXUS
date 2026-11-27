/** AI layer: turns engine results into explanations and rejects unverifiable moves. */
import { z } from 'zod';
import { positionFeatures } from '../../../shared/analysis/features.ts';
import { legalMoves, parseFen, toSan } from '../../../shared/chess/index.ts';
import type { AiSettings, AnalysisResult, Explanation, SystemStatus } from '../../../shared/types.ts';
import { AiError, WorkersAi } from './cloudflare.ts';
import { RESPONSE_SCHEMA, buildMessages } from './prompt.ts';
import { ruleExplanation } from './rules.ts';

const text = z.string().max(1500);
const list = z.array(text).max(8);
/** Models sometimes answer null where there is nothing to say. */
const optional = text.nullable().transform((v) => v ?? '');
const answerSchema = z.object({
  summary: text.min(1), strategy: list, tactics: list, kingSafety: optional, weaknesses: list, plans: list, mistake: optional,
});
type Answer = z.infer<typeof answerSchema>;

/** Piece moves, captures and castling. Bare square names ("e4") are legitimate prose. */
const MOVE_TOKEN = /(?<![A-Za-z0-9])(O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?)(?![A-Za-z0-9])/g;

export function allowedMoves(result: AnalysisResult): Set<string> {
  const clean = (s: string) => s.replace(/[+#!?]/g, '');
  const position = parseFen(result.fen);
  const legal = legalMoves(position);
  const allowed = new Set(legal.map((m) => clean(toSan(position, m, legal))));
  for (const l of result.lines) for (const m of l.san) allowed.add(clean(m));
  if (result.lastMove) allowed.add(clean(result.lastMove.san)).add(clean(result.lastMove.bestSan));
  for (const f of positionFeatures(position).forks) allowed.add(clean(f.split(' ')[0]!));
  return allowed;
}

/** Drops every sentence that cites a move found nowhere in the analysis. */
export function filterAnswer(answer: Answer, allowed: Set<string>): { answer: Answer; removed: number } {
  let removed = 0;
  const check = (s: string): string =>
    s.split(/(?<=[.!?])\s+(?=\p{Lu})/u)
      .filter((sentence) => {
        const ok = [...sentence.matchAll(MOVE_TOKEN)].every((m) => allowed.has(m[1]!));
        if (!ok) removed++;
        return ok;
      })
      .join(' ');
  const items = (a: string[]) => a.map(check).filter(Boolean);
  return {
    answer: {
      summary: check(answer.summary), strategy: items(answer.strategy), tactics: items(answer.tactics),
      kingSafety: check(answer.kingSafety), weaknesses: items(answer.weaknesses), plans: items(answer.plans),
      mistake: check(answer.mistake),
    },
    removed,
  };
}

function parseAnswer(raw: unknown): Answer {
  let value = raw;
  if (typeof raw === 'string') {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    try { value = JSON.parse(raw.slice(start, end + 1)); }
    catch { throw new AiError('A modell nem érvényes JSON választ adott.'); }
  }
  const parsed = answerSchema.safeParse(value);
  if (!parsed.success) throw new AiError('A modell válasza nem felel meg az elvárt szerkezetnek.');
  return parsed.data;
}

export class Explainer {
  private ai: WorkersAi;
  private settings: () => AiSettings;
  private cache = new Map<string, Explanation>();
  private pending = new Map<string, Promise<Explanation>>();
  private lastError: string | null = null;
  private lastSuccessAt: string | null = null;
  private requests = 0;

  constructor(ai: WorkersAi, settings: () => AiSettings) {
    this.ai = ai;
    this.settings = settings;
  }

  status(): SystemStatus['ai'] {
    const s = this.settings();
    const state = !s.enabled ? 'disabled' : !this.ai.configured ? 'unconfigured'
      : this.lastError ? 'error' : this.lastSuccessAt ? 'ready' : 'untested';
    return { state, model: s.model, lastError: this.lastError, lastSuccessAt: this.lastSuccessAt, requests: this.requests };
  }

  resetStatus(): void {
    this.lastError = null;
    this.lastSuccessAt = null;
    this.cache.clear();
  }

  async explain(result: AnalysisResult, language?: 'hu' | 'en'): Promise<Explanation> {
    const s = this.settings();
    const lang = language ?? s.language;
    const features = positionFeatures(parseFen(result.fen));
    const fallback = (notice: string) => ruleExplanation(result, features, lang, notice);
    if (!s.enabled) return fallback('Az AI-réteg ki van kapcsolva.');
    if (!this.ai.configured) return fallback('A Cloudflare AI nincs beállítva (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN).');
    if (result.terminal) return fallback('Befejezett állásnál nincs szükség AI-magyarázatra.');

    const key = JSON.stringify([s.model, lang, result.fen, result.lines.map((l) => [l.score, l.san[0]]), result.lastMove?.uci]);
    const hit = this.cache.get(key);
    if (hit) return hit;
    let job = this.pending.get(key);
    if (!job) {
      job = this.ask(s.model, result, features, lang, key)
        .catch((e) => {
          const message = e instanceof AiError ? e.message : 'Váratlan AI-hiba.';
          if (!(e instanceof AiError)) console.error(e);
          this.lastError = message;
          return fallback(`AI-hiba: ${message} Szabályalapú összefoglaló látható.`);
        })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
  }

  private async ask(model: string, result: AnalysisResult, features: ReturnType<typeof positionFeatures>, language: 'hu' | 'en', key: string): Promise<Explanation> {
    this.requests++;
    const raw = await this.ai.run(model, {
      messages: buildMessages(result, features, language),
      response_format: { type: 'json_schema', json_schema: RESPONSE_SCHEMA },
      max_tokens: 1200,
      temperature: 0.2,
    });
    const { answer, removed } = filterAnswer(parseAnswer(raw), allowedMoves(result));
    if (!answer.summary) throw new AiError('A modell válasza ellenőrizhetetlen lépésekre épült.');
    const explanation: Explanation = {
      source: 'cloudflare-ai', model, language, ...answer,
      notice: removed ? `${removed} mondatot eltávolítottunk, mert az elemzésben nem szereplő lépésre hivatkozott.` : null,
    };
    this.lastError = null;
    this.lastSuccessAt = new Date().toISOString();
    this.cache.set(key, explanation);
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return explanation;
  }
}
