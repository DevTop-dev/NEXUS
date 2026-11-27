/** The Cloudflare endpoint is replaced by a local mock; no real model is called. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterAnswer } from '../../backend/src/ai/explainer.ts';
import { START, api, mockCloudflare, testApp } from '../helpers/server.ts';

const answer = {
  summary: 'Az állás kiegyenlített.', strategy: ['Küzdelem a centrumért.'], tactics: [], kingSafety: 'Mindkét király középen áll.',
  weaknesses: [], plans: ['Fejlesztés.'], mistake: '',
};

async function run(reply: Parameters<typeof mockCloudflare>[0], language: 'hu' | 'en' = 'hu') {
  const cf = await mockCloudflare(reply);
  const app = await testApp({ env: cf.env });
  const analysis = (await api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 'a', fen: START, depth: 4, context: { source: 'webapp' } })).body;
  const explain = () => api(app.url, app.admin, 'POST', '/api/explain', { requestId: 'e', analysisId: analysis.analysisId, language });
  return { cf, app, analysis, explain, stop: async () => { await app.stop(); await cf.stop(); } };
}

test('calls Workers AI with the documented request and caches the answer', async () => {
  const t = await run(() => ({ json: { success: true, result: { response: answer } } }));
  try {
    const first = (await t.explain()).body;
    assert.equal(first.source, 'cloudflare-ai');
    assert.equal(first.summary, answer.summary);
    await t.explain();
    assert.equal(t.cf.calls.length, 1);
    const call = t.cf.calls[0]!;
    assert.equal(call.url, '/accounts/acc123/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    assert.equal(call.auth, 'Bearer secret-token-xyz');
    assert.equal(call.body.response_format.type, 'json_schema');
    assert.match(call.body.messages[0].content, /Hungarian/);
    assert.ok(JSON.parse(call.body.messages[1].content).engine.lines.length);
    const status = (await api(t.app.url, t.app.admin, 'GET', '/api/status')).body;
    assert.equal(status.ai.state, 'ready');
    assert.ok(!JSON.stringify(status).includes('secret-token-xyz'));
  } finally { await t.stop(); }
});

test('accepts the OpenAI-style response shape with a JSON string', async () => {
  const t = await run(() => ({ json: { success: true, result: { choices: [{ message: { content: '```json\n' + JSON.stringify(answer) + '\n```' } }] } } }));
  try { assert.equal((await t.explain()).body.source, 'cloudflare-ai'); } finally { await t.stop(); }
});

for (const [name, reply, pattern] of [
  ['bad token', { status: 401, json: { success: false, errors: [{ message: 'Authentication error' }] } }, /token/],
  ['rate limit', { status: 429, json: { success: false, errors: [] } }, /korlát/],
  ['retired model', { status: 410, json: { success: false, errors: [{ message: '5028' }] } }, /kivezették/],
  ['wrong structure', { json: { success: true, result: { response: { hello: 1 } } } }, /szerkezet/],
  ['not JSON', { json: { success: true, result: { response: 'Sorry, I cannot.' } } }, /JSON/],
] as const) {
  test(`falls back honestly: ${name}`, async () => {
    const t = await run(() => reply);
    try {
      const e = (await t.explain()).body;
      assert.equal(e.source, 'rules');
      assert.equal(e.model, null);
      assert.match(e.notice, pattern);
      assert.ok(e.summary.length > 10);
      assert.equal((await api(t.app.url, t.app.admin, 'GET', '/api/status')).body.ai.state, 'error');
    } finally { await t.stop(); }
  });
}

test('unconfigured AI is reported as such, in the requested language', async () => {
  const app = await testApp();
  try {
    const a = (await api(app.url, app.admin, 'POST', '/api/analyze', { requestId: 'a', fen: START, depth: 3, context: { source: 'webapp' } })).body;
    const e = (await api(app.url, app.admin, 'POST', '/api/explain', { requestId: 'e', analysisId: a.analysisId, language: 'en' })).body;
    assert.equal(e.source, 'rules');
    assert.match(e.summary, /Engine score/);
    assert.equal((await api(app.url, app.admin, 'GET', '/api/status')).body.ai.state, 'unconfigured');
  } finally { await app.stop(); }
});

test('sentences citing moves outside the analysis are removed', () => {
  const { answer: out, removed } = filterAnswer(
    { ...answer, summary: 'A Nf3 jó lépés. A Qh7 azonnal nyer. Az e4 mező fontos.', tactics: ['Játszd: Rxa8.'] },
    new Set(['Nf3']),
  );
  assert.equal(out.summary, 'A Nf3 jó lépés. Az e4 mező fontos.');
  assert.deepEqual(out.tactics, []);
  assert.equal(removed, 2);
});
