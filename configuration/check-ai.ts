/** Makes one real Cloudflare Workers AI request with the configured credentials. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../backend/src/app.ts';
import { WorkersAi } from '../backend/src/ai/cloudflare.ts';
import { Explainer } from '../backend/src/ai/explainer.ts';
import { loadConfig } from '../backend/src/config.ts';
import { DEFAULT_SETTINGS, type AnalysisResult } from '../shared/types.ts';

const envFile = join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const config = loadConfig();
const model = process.argv[2] ?? DEFAULT_SETTINGS.ai.model;
const ai = new WorkersAi(config.cloudflare);
if (!ai.configured) {
  console.error('HIBA: add meg a CLOUDFLARE_ACCOUNT_ID és CLOUDFLARE_API_TOKEN értékét a .env fájlban.');
  process.exit(1);
}
// A fixed, hand-written sample position; only the AI connection is being tested.
const sample: AnalysisResult = {
  analysisId: 'check', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3',
  depth: 12, targetDepth: 12, multipv: 1, nodes: 0, nps: 0, timeMs: 0, engine: 'sample', cached: false, complete: true,
  terminal: null, createdAt: new Date().toISOString(),
  lines: [{ rank: 1, depth: 12, score: { type: 'cp', value: 20 }, pv: ['g8f6'], san: ['Nf6'] }],
};
const explanation = await new Explainer(ai, () => ({ ...DEFAULT_SETTINGS.ai, model })).explain(sample);
console.log(JSON.stringify(explanation, null, 2));
if (explanation.source !== 'cloudflare-ai') {
  console.error('HIBA: a Cloudflare AI hívás nem sikerült (lásd a "notice" mezőt).');
  process.exit(1);
}
console.log(`RENDBEN: a ${model} modell válaszolt.`);
