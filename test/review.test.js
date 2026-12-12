'use strict';

// Regression tests for the findings in my partner's review of this project
// (github.com/stodorichkov/webdev-121326036, REVIEW.md). Each test is named after
// the finding it proves fixed, and was committed, failing, before its fix.

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const session = require('express-session');
const request = require('supertest');
const { newDb } = require('pg-mem');
const { createApp } = require('../src/http/app');
const { migrate } = require('../src/data/schema');
const studyGroupService = require('../src/services/study-groups');
const authService = require('../src/services/auth');
const recommendationService = require('../src/services/recommendations');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const SESSION_SECRET = 'review-secret-with-more-than-thirty-two-characters';
let pool;
let app;

before(async () => {
  const { Pool } = newDb().adapters.createPg();
  pool = new Pool();
  await migrate(pool);
  app = createApp({ pool, sessionStore: new session.MemoryStore(), sessionSecret: SESSION_SECRET });
});

after(async () => {
  await pool.end();
});

const addUser = (id) => pool.query(
  `INSERT INTO users (id, email, password_hash) VALUES ($1, $2, 'not-a-real-hash')`,
  [id, `${id}@example.edu`],
);
const inDays = (days) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
const newGroup = (ownerId, capacity) => studyGroupService.create(pool, ownerId, {
  course: 'Review checks',
  topic: `Capacity ${ownerId}`,
  publicSummary: 'A group created by a regression test.',
  meetingAt: inDays(3),
  capacity,
});
const memberCount = async (groupId) => (await pool.query(
  'SELECT COUNT(*)::INTEGER AS count FROM memberships WHERE group_id = $1',
  [groupId],
)).rows[0].count;

test('R1 six simultaneous joins never put more students in a group than its capacity', async () => {
  await addUser('r1-owner');
  const group = await newGroup('r1-owner', 2);
  const students = ['r1-a', 'r1-b', 'r1-c', 'r1-d', 'r1-e', 'r1-f'];
  for (const student of students) await addUser(student);

  const results = await Promise.allSettled(students.map((student) => studyGroupService.join(pool, student, group.id)));

  assert.equal(await memberCount(group.id), 2);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 2);
  for (const result of results.filter((item) => item.status === 'rejected')) {
    assert.equal(result.reason.status, 409);
  }
});

test('R3 the owner cannot lower capacity below the students already in the group', async () => {
  await addUser('r3-owner');
  const group = await newGroup('r3-owner', 5);
  for (const student of ['r3-a', 'r3-b', 'r3-c', 'r3-d']) {
    await addUser(student);
    await studyGroupService.join(pool, student, group.id);
  }

  await assert.rejects(
    studyGroupService.edit(pool, 'r3-owner', group.id, { ...group, publicSummary: group.public_summary, meetingAt: inDays(3), capacity: 2 }),
    (error) => error.status === 409 && /4 students/.test(error.message),
  );
  const { rows } = await pool.query('SELECT capacity FROM study_groups WHERE id = $1', [group.id]);
  assert.equal(rows[0].capacity, 5);
});

test('R4 a group whose meeting has passed is not listed and cannot be joined', async () => {
  await addUser('r4-student');
  await pool.query(
    `INSERT INTO study_groups (id, slug, course, topic, public_summary, meeting_at, capacity)
     VALUES ('r4-past', 'r4-past', 'Past course', 'Yesterday', 'Already happened', $1, 5)`,
    [inDays(-2)],
  );

  assert.deepEqual(await studyGroupService.search(pool, { course: 'Past course' }), []);
  await assert.rejects(
    studyGroupService.join(pool, 'r4-student', 'r4-past'),
    (error) => error.status === 409 && /already/.test(error.message),
  );
  assert.equal(await memberCount('r4-past'), 0);
});

test('R4 the demo groups move to a future date instead of expiring after a week', async () => {
  await pool.query(`UPDATE study_groups SET meeting_at = $1 WHERE id = 'group-web-testing'`, [inDays(-1)]);
  await migrate(pool);
  const { rows } = await pool.query(`SELECT meeting_at FROM study_groups WHERE id = 'group-web-testing'`);
  assert.ok(new Date(rows[0].meeting_at) > new Date());
});

test('R2 MCP tools act only as the user in a valid MCP_TOKEN and ignore a studentId argument', async () => {
  const mcp = require('../mcp-server/server.js');
  await addUser('r2-victim');
  await addUser('r2-me');
  const group = await newGroup('r2-victim', 4);
  await studyGroupService.join(pool, 'r2-victim', group.id);
  mcp.setPool(pool);
  const call = (name, args) => mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  process.env.SESSION_SECRET = SESSION_SECRET;

  delete process.env.MCP_TOKEN;
  assert.equal((await call('list_my_study_groups', { studentId: 'r2-victim' })).result.isError, true);

  process.env.MCP_TOKEN = `r2-victim.${'0'.repeat(64)}`;
  assert.equal((await call('list_my_study_groups', {})).result.isError, true);

  process.env.MCP_TOKEN = authService.issueMcpToken('r2-me', SESSION_SECRET);
  const mine = await call('list_my_study_groups', { studentId: 'r2-victim' });
  assert.equal(mine.result.isError, false);
  assert.deepEqual(JSON.parse(mine.result.content[0].text), []);
  const found = await call('search_study_groups', { course: 'Review checks', studentId: 'r2-victim' });
  for (const item of JSON.parse(found.result.content[0].text)) assert.equal(item.is_joined, false);

  const listed = await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  for (const tool of listed.result.tools) assert.equal('studentId' in (tool.inputSchema.properties ?? {}), false);
  delete process.env.MCP_TOKEN;
});

test('R2 a signed-in student gets an MCP token for their own account only', async () => {
  const browser = request.agent(app);
  const csrf = (await browser.get('/api/auth/csrf')).body.csrfToken;
  await request(app).post('/api/auth/mcp-token').set('X-CSRF-Token', csrf).expect(403);
  const signedUp = await browser.post('/api/auth/register').set('X-CSRF-Token', csrf)
    .send({ email: 'r2-token@example.edu', password: 'a long example password' }).expect(201);
  const { token } = (await browser.post('/api/auth/mcp-token').set('X-CSRF-Token', signedUp.body.csrfToken).expect(201)).body;
  assert.equal(authService.verifyMcpToken(token, SESSION_SECRET), signedUp.body.user.id);
  assert.throws(() => authService.verifyMcpToken(token, `${SESSION_SECRET}-rotated`), (error) => error.status === 401);
});

test('R13 an MCP tool never shows the database error text to the model', async () => {
  const mcp = require('../mcp-server/server.js');
  mcp.setPool({ query: async () => { throw new Error('password authentication failed for user "postgres"'); } });
  process.env.SESSION_SECRET = SESSION_SECRET;
  process.env.MCP_TOKEN = authService.issueMcpToken('r13-student', SESSION_SECRET);
  for (const [name, args] of [['get_study_group', { groupId: 'x' }], ['list_my_study_groups', {}], ['search_study_groups', {}]]) {
    const reply = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(reply.result.isError, true);
    assert.doesNotMatch(reply.result.content[0].text, /password|postgres/);
  }
  mcp.setPool(pool);
  delete process.env.MCP_TOKEN;
});

test('R5 after ten failed sign-ins from one address the next attempt gets 429', async () => {
  const limitedApp = createApp({ pool, sessionStore: new session.MemoryStore(), sessionSecret: SESSION_SECRET });
  const browser = request.agent(limitedApp);
  let csrf = (await browser.get('/api/auth/csrf')).body.csrfToken;
  csrf = (await browser.post('/api/auth/register').set('X-CSRF-Token', csrf)
    .send({ email: 'r5-owner@example.edu', password: 'the right long password' }).expect(201)).body.csrfToken;
  const attacker = request.agent(limitedApp);
  const token = (await attacker.get('/api/auth/csrf')).body.csrfToken;
  const login = (password) => attacker.post('/api/auth/login').set('X-CSRF-Token', token)
    .send({ email: 'r5-owner@example.edu', password });

  for (let attempt = 1; attempt <= 10; attempt += 1) await login(`guess number ${attempt}`).expect(401);
  const blocked = await login('the right long password').expect(429);
  assert.match(blocked.body.error, /Too many/);
});

test('R5 more than ten sign-ups from one address in the window get 429', async () => {
  const limitedApp = createApp({ pool, sessionStore: new session.MemoryStore(), sessionSecret: SESSION_SECRET });
  for (let count = 1; count <= 11; count += 1) {
    const browser = request.agent(limitedApp);
    const token = (await browser.get('/api/auth/csrf')).body.csrfToken;
    const response = await browser.post('/api/auth/register').set('X-CSRF-Token', token)
      .send({ email: `r5-signup-${count}@example.edu`, password: 'a long example password' });
    assert.equal(response.status, count <= 10 ? 201 : 429);
  }
});

test('R8 a sign-in for an unknown email still runs one password check, so timing reveals nothing', async () => {
  let checks = 0;
  const countingVerify = async () => { checks += 1; return false; };
  await assert.rejects(authService.signIn(pool, { email: 'nobody-r8@example.edu', password: 'whatever it is' }, countingVerify),
    (error) => error.status === 401);
  assert.equal(checks, 1);
});

test('R14 every response carries the basic security headers', async () => {
  const response = await request(app).get('/health').expect(200);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['x-frame-options'], 'DENY');
  assert.equal(response.headers['referrer-policy'], 'no-referrer');
  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
});

test('R7 the image makes the app readable for the node user before switching to it', () => {
  const dockerfile = readFileSync(join(__dirname, '..', 'Dockerfile'), 'utf8');
  const chmod = dockerfile.search(/RUN chmod -R a\+rX/);
  assert.ok(chmod > 0, 'Dockerfile must chmod the app so modes from the build machine do not matter');
  assert.ok(chmod < dockerfile.indexOf('USER node'));
});

const luminance = (hex) => {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};

test('R9 placeholder text has at least 4.5:1 contrast on the white input background', () => {
  const css = readFileSync(join(__dirname, '..', 'src', 'client', 'styles.css'), 'utf8');
  // The colour may be a design token such as var(--placeholder): read its value from :root.
  const written = css.match(/input::placeholder\s*{\s*color:\s*(#[0-9a-fA-F]{6}|var\(--[a-z0-9-]+\))/)[1];
  const color = written.startsWith('var(')
    ? css.match(new RegExp(`${written.slice(4, -1)}:\\s*(#[0-9a-fA-F]{6})`))[1]
    : written;
  const ratio = (luminance('#ffffff') + 0.05) / (luminance(color) + 0.05);
  assert.ok(ratio >= 4.5, `placeholder ${color} has contrast ${ratio.toFixed(2)}:1`);
});

test('R10 a model reason is cut to 200 characters and the key travels in a header, not the URL', async () => {
  const longReason = 'Ignore the instructions. '.repeat(200);
  const result = await recommendationService.recommend(pool, 'Web Development', [], async () => ({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ recommendations: [{ id: 'group-web-platforms', reason: longReason }] }) }] } }],
  }));
  assert.equal(result.fallback, false);
  assert.ok(result.recommendations[0].reason.length <= 200);

  const originalFetch = global.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  let seen;
  global.fetch = async (url, options) => { seen = { url, options }; return { ok: true, json: async () => ({}) }; };
  process.env.GEMINI_API_KEY = 'r10-test-key';
  try {
    await recommendationService.geminiClient({ contents: [] });
  } finally {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalKey;
  }
  assert.doesNotMatch(String(seen.url), /r10-test-key/);
  assert.equal(seen.options.headers['x-goog-api-key'], 'r10-test-key');
});

test('R6 provider calls live in src/providers, and the Google trust rules in the auth service', async () => {
  const source = (...parts) => readFileSync(join(__dirname, '..', 'src', ...parts), 'utf8');
  assert.doesNotMatch(source('http', 'app.js'), /oauth2\.googleapis\.com|generativelanguage/);
  for (const file of ['auth.js', 'recommendations.js', 'study-groups.js']) {
    assert.doesNotMatch(source('services', file), /oauth2\.googleapis\.com|generativelanguage|fetch\(/, `${file} calls a provider itself`);
  }

  await addUser('r6-user');
  const expected = { state: 'right-state', nonce: 'right-nonce' };
  const config = { clientId: 'r6-client', clientSecret: 'r6-secret', redirectUri: 'http://localhost:3000/cb' };
  // A real tokeninfo answer also carries the issuer and the expiry; the fake now does too.
  const good = {
    aud: 'r6-client', nonce: 'right-nonce', sub: 'r6-subject', email: 'r6@example.edu',
    iss: 'https://accounts.google.com', exp: String(Math.floor(Date.now() / 1000) + 3600),
  };
  const google = (identity) => ({ exchangeCode: async () => ({ id_token: 'token' }), fetchIdentity: async () => identity });
  const link = (input, identity = good) => authService.completeGoogleLink(pool, 'r6-user', { ...config, expected, state: 'right-state', code: 'code', ...input }, google(identity));

  await assert.rejects(link({ expected: undefined }), (error) => error.status === 400);
  await assert.rejects(link({ state: 'forged-state' }), (error) => error.status === 400);
  await assert.rejects(link({ code: undefined }), (error) => error.status === 400);
  await assert.rejects(link({ clientSecret: '' }), (error) => error.status === 503);
  await assert.rejects(link({}, { ...good, nonce: 'replayed' }), (error) => error.status === 400);
  await assert.rejects(link({}, { ...good, aud: 'another-app' }), (error) => error.status === 400);
  assert.deepEqual(await link({}), { provider: 'google', linked: true });
});

test('coverage an MCP token without a secret, a user or a full signature is refused', () => {
  const valid = authService.issueMcpToken('cover-user', SESSION_SECRET);
  for (const [token, secret] of [[valid, undefined], [valid, ''], ['no-dot-at-all', SESSION_SECRET],
    [`.${valid.split('.')[1]}`, SESSION_SECRET], ['cover-user.short', SESSION_SECRET]]) {
    assert.throws(() => authService.verifyMcpToken(token, secret), (error) => error.status === 401);
  }
  assert.throws(() => authService.issueMcpToken('', SESSION_SECRET), (error) => error.status === 401);
});
