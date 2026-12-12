'use strict';

// The live site showed the fallback notice for a day because Google had retired the model,
// and nothing in the logs said so. These tests keep that failure visible and the model name
// in one place.

const assert = require('node:assert/strict');
const { after, before, mock, test } = require('node:test');
const { newDb } = require('pg-mem');
const { migrate } = require('../src/data/schema');
const recommendationService = require('../src/services/recommendations');
const gemini = require('../src/providers/gemini');

let pool;

before(async () => {
  const { Pool } = newDb().adapters.createPg();
  pool = new Pool();
  await migrate(pool);
});

after(async () => {
  await pool.end();
});

test('AC-11 a failing model call is logged with its reason, without the prompt or the key', async () => {
  const logged = mock.method(console, 'error', () => {});
  try {
    const result = await recommendationService.recommend(pool, 'Web Development', ['API'], async () => {
      throw new Error('Gemini returned 404');
    });
    assert.equal(result.fallback, true);
    const line = logged.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
    assert.match(line, /Gemini returned 404/);
    assert.doesNotMatch(line, /Web Development|API/);
  } finally {
    logged.mock.restore();
  }
});

test('AC-10 the Gemini client calls the model named in MODEL, a current non-preview model', async () => {
  assert.match(gemini.MODEL, /^gemini-3\.\d+-flash/);
  assert.doesNotMatch(gemini.MODEL, /preview|latest/);

  const originalFetch = global.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  let calledUrl = '';
  global.fetch = async (url) => { calledUrl = String(url); return { ok: true, json: async () => ({}) }; };
  process.env.GEMINI_API_KEY = 'model-test-key';
  try {
    await gemini.geminiClient({ contents: [] });
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalKey;
  }
  assert.ok(calledUrl.includes(`/models/${gemini.MODEL}:generateContent`));
});

const fakeReply = (text) => async () => ({ candidates: [{ content: { parts: [{ text }] } }] });
const GOOD = JSON.stringify({ recommendations: [{ id: 'group-web-platforms', reason: 'Matches forms.' }] });

test('AC-10 the request asks Gemini for JSON only, so the answer needs no clean-up', async () => {
  let sent;
  await recommendationService.recommend(pool, 'Web Development', ['forms'], async (payload) => {
    sent = payload;
    return fakeReply(GOOD)();
  });
  assert.equal(sent.generationConfig.responseMimeType, 'application/json');
});

test('AC-10 a reply wrapped in a markdown code fence is still read, and still checked against real groups', async () => {
  const fenced = `\`\`\`json\n${GOOD}\n\`\`\``;
  const result = await recommendationService.recommend(pool, 'Web Development', ['forms'], fakeReply(fenced));
  assert.equal(result.fallback, false);
  assert.deepEqual(result.recommendations.map((item) => item.id), ['group-web-platforms']);

  const invented = '```json\n{"recommendations":[{"id":"no-such-group","reason":"made up"}]}\n```';
  assert.equal((await recommendationService.recommend(pool, 'Web Development', ['forms'], fakeReply(invented))).fallback, true);
});
