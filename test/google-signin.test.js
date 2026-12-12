'use strict';

// Sign in with Google (course requirement 8 and 9): sign-in and sign-up with the provider, one
// person one account, linking by email only when Google says the address is verified, and the
// OAuth protections (state, nonce, audience, PKCE). Google itself is always a fake here.

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { after, before, test } = require('node:test');
const session = require('express-session');
const request = require('supertest');
const { newDb } = require('pg-mem');
const { createApp } = require('../src/http/app');
const { migrate } = require('../src/data/schema');
const authService = require('../src/services/auth');
const realGoogle = require('../src/providers/google');

const SECRET = 'google-test-secret-with-more-than-thirty-two-characters';
const REDIRECT = 'http://localhost:3000/api/auth/google/callback';
let pool;

before(async () => {
  const { Pool } = newDb().adapters.createPg();
  pool = new Pool();
  await migrate(pool);
});

after(async () => {
  await pool.end();
});

let counter = 0;
const unique = (prefix) => `${prefix}-${++counter}`;
const identityOf = (over = {}) => ({
  aud: 'client-id',
  iss: 'https://accounts.google.com',
  exp: String(Math.floor(Date.now() / 1000) + 3600),
  nonce: 'nonce-1',
  sub: unique('sub'),
  email: `${unique('person')}@example.edu`,
  email_verified: 'true',
  ...over,
});
const inputOf = (over = {}) => ({
  state: 'state-1',
  code: 'auth-code',
  expected: { state: 'state-1', nonce: 'nonce-1', verifier: 'verifier-1', mode: 'signin' },
  clientId: 'client-id',
  clientSecret: 'client-secret',
  redirectUri: REDIRECT,
  ...over,
});
const googleReturning = (identity, calls = []) => ({
  ...realGoogle,
  exchangeCode: async (args) => { calls.push(args); return { id_token: 'token' }; },
  fetchIdentity: async () => identity,
});
const count = async (table) => (await pool.query(`SELECT COUNT(*)::INTEGER AS n FROM ${table}`)).rows[0].n;
const refused = (status, pattern) => (error) => error.status === status && (!pattern || pattern.test(error.message));

test('AC-19 a visitor signs up with a verified Google address and gets one account without a password', async () => {
  const identity = identityOf();
  const usersBefore = await count('users');

  const first = await authService.signInWithGoogle(pool, inputOf(), googleReturning(identity));
  assert.equal(first.outcome, 'created');
  assert.equal(first.user.email, identity.email);
  const row = (await pool.query('SELECT password_hash FROM users WHERE id = $1', [first.user.id])).rows[0];
  assert.equal(row.password_hash, null);
  assert.equal(await count('users'), usersBefore + 1);

  const again = await authService.signInWithGoogle(pool, inputOf(), googleReturning(identity));
  assert.equal(again.outcome, 'signed_in');
  assert.equal(again.user.id, first.user.id);
  assert.equal(await count('users'), usersBefore + 1);

  await assert.rejects(
    authService.signIn(pool, { email: identity.email, password: 'a password nobody chose' }),
    refused(401),
  );
});

test('AC-20 a student with a password who signs in with Google by the same verified email is still one account', async () => {
  const email = `${unique('both')}@example.edu`;
  const password = 'a long example password';
  const local = await authService.register(pool, { email, password });
  const usersBefore = await count('users');

  const viaGoogle = await authService.signInWithGoogle(pool, inputOf(), googleReturning(identityOf({ email })));
  assert.equal(viaGoogle.outcome, 'linked');
  assert.equal(viaGoogle.user.id, local.id);
  assert.equal(await count('users'), usersBefore);

  const identityRow = (await pool.query('SELECT user_id FROM linked_google_identities WHERE email = $1', [email])).rows[0];
  assert.equal(identityRow.user_id, local.id);
  assert.equal((await authService.signIn(pool, { email, password })).id, local.id);
});

test('AC-21 an email Google has not verified is never linked to an account or used to create one', async () => {
  const email = `${unique('victim')}@example.edu`;
  await authService.register(pool, { email, password: 'a long example password' });
  const usersBefore = await count('users');
  const identitiesBefore = await count('linked_google_identities');

  for (const flag of ['false', false, undefined, 'maybe']) {
    await assert.rejects(
      authService.signInWithGoogle(pool, inputOf(), googleReturning(identityOf({ email, email_verified: flag }))),
      refused(403, /not verified/),
    );
  }
  await assert.rejects(
    authService.signInWithGoogle(pool, inputOf(), googleReturning(identityOf({ email_verified: 'false' }))),
    refused(403),
  );
  assert.equal(await count('users'), usersBefore);
  assert.equal(await count('linked_google_identities'), identitiesBefore);
});

test('AC-21 a boolean true from Google counts as verified', async () => {
  const result = await authService.signInWithGoogle(pool, inputOf(), googleReturning(identityOf({ email_verified: true })));
  assert.equal(result.outcome, 'created');
});

test('AC-22 the Google callback refuses a forged state, a replayed nonce, another app and a stale or foreign token', async () => {
  const cases = [
    [inputOf({ state: 'forged' }), identityOf(), 400, /state/],
    [inputOf({ expected: undefined }), identityOf(), 400, /state/],
    [inputOf({ state: undefined }), identityOf(), 400, /state/],
    [inputOf({ code: undefined }), identityOf(), 400, /authorization code/],
    [inputOf({ clientSecret: '' }), identityOf(), 503, /not configured/],
    [inputOf({ clientId: '' }), identityOf(), 503, /not configured/],
    [inputOf(), identityOf({ nonce: 'replayed' }), 400, /invalid/],
    [inputOf(), identityOf({ aud: 'another-app' }), 400, /invalid/],
    [inputOf(), identityOf({ sub: undefined }), 400, /invalid/],
    [inputOf(), identityOf({ iss: 'https://evil.example' }), 400, /invalid/],
    [inputOf(), identityOf({ exp: String(Math.floor(Date.now() / 1000) - 10) }), 400, /invalid/],
    [inputOf(), identityOf({ email: '' }), 400, /invalid/],
    [inputOf(), identityOf({ email: undefined }), 400, /invalid/],
  ];
  const usersBefore = await count('users');
  for (const [input, identity, status, pattern] of cases) {
    await assert.rejects(authService.signInWithGoogle(pool, input, googleReturning(identity)), refused(status, pattern));
  }
  assert.equal(await count('users'), usersBefore);
});

test('AC-22 the start of the flow sends PKCE S256 and the code exchange carries the matching verifier', async () => {
  await assert.rejects(authService.startGoogleAuth({ mode: 'signin', clientId: '', redirectUri: REDIRECT }), refused(503));
  await assert.rejects(authService.startGoogleAuth({ mode: 'link', clientId: 'client-id', redirectUri: REDIRECT }), refused(401));

  const started = authService.startGoogleAuth({ mode: 'signin', clientId: 'client-id', redirectUri: REDIRECT });
  const url = new URL(started.url);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('client_id'), 'client-id');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('scope'), 'openid email');
  assert.equal(url.searchParams.get('state'), started.expected.state);
  assert.equal(url.searchParams.get('nonce'), started.expected.nonce);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const challenge = createHash('sha256').update(started.expected.verifier).digest('base64url');
  assert.equal(url.searchParams.get('code_challenge'), challenge);
  assert.ok(started.expected.verifier.length >= 43, 'PKCE verifier must be at least 43 characters');
  assert.equal(started.expected.mode, 'signin');
  assert.notEqual(started.expected.state, authService.startGoogleAuth({ mode: 'signin', clientId: 'client-id', redirectUri: REDIRECT }).expected.state);

  const calls = [];
  const identity = identityOf({ nonce: started.expected.nonce });
  await authService.signInWithGoogle(pool, inputOf({ state: started.expected.state, expected: started.expected }), googleReturning(identity, calls));
  assert.equal(calls[0].codeVerifier, started.expected.verifier);
  assert.equal(calls[0].code, 'auth-code');
  assert.equal(calls[0].redirectUri, REDIRECT);

  const link = authService.startGoogleAuth({ mode: 'link', userId: 'someone', clientId: 'client-id', redirectUri: REDIRECT });
  assert.deepEqual([link.expected.mode, link.expected.userId], ['link', 'someone']);
  assert.equal(authService.startGoogleAuth({ mode: 'anything else', clientId: 'client-id', redirectUri: REDIRECT }).expected.mode, 'signin');
});

test('AC-19 two first-time Google sign-ins at the same moment still make one account', async () => {
  const identity = identityOf();
  const usersBefore = await count('users');
  const results = await Promise.all([
    authService.signInWithGoogle(pool, inputOf(), googleReturning(identity)),
    authService.signInWithGoogle(pool, inputOf(), googleReturning(identity)),
  ]);
  assert.equal(results[0].user.id, results[1].user.id);
  assert.equal(await count('users'), usersBefore + 1);
});

// ---- the HTTP side: start, callback, redirects, the session ----

const withGoogleEnv = async (work) => {
  const saved = [process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET];
  process.env.GOOGLE_CLIENT_ID = 'client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret';
  try {
    await work();
  } finally {
    if (saved[0] === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = saved[0];
    if (saved[1] === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = saved[1];
  }
};
const buildApp = (identityFor) => createApp({
  pool,
  sessionStore: new session.MemoryStore(),
  sessionSecret: SECRET,
  google: { ...realGoogle, exchangeCode: async () => ({ id_token: 'token' }), fetchIdentity: async () => identityFor() },
});
const startFlow = async (browser, mode = 'signin') => {
  const csrf = (await browser.get('/api/auth/csrf')).body.csrfToken;
  const response = await browser.post('/api/auth/google/start').set('X-CSRF-Token', csrf).send({ mode });
  return { csrf, response, url: response.body.url ? new URL(response.body.url) : null };
};

test('AC-19 the page learns whether Google sign-in is configured', async () => {
  const app = buildApp(() => identityOf());
  assert.equal((await request(app).get('/api/auth/config').expect(200)).body.googleEnabled, false);
  await withGoogleEnv(async () => {
    assert.equal((await request(app).get('/api/auth/config').expect(200)).body.googleEnabled, true);
  });
});

test('AC-19 over HTTP a visitor starts Google sign-in, comes back, and has a session for one account', async () => {
  await withGoogleEnv(async () => {
    let nonce;
    const identity = identityOf();
    const app = buildApp(() => ({ ...identity, nonce }));
    const browser = request.agent(app);

    const started = await startFlow(browser);
    assert.equal(started.response.status, 200);
    nonce = started.url.searchParams.get('nonce');
    assert.equal(started.url.searchParams.get('redirect_uri'), 'http://localhost:3000/api/auth/google/callback');

    const back = await browser.get('/api/auth/google/callback').query({ state: started.url.searchParams.get('state'), code: 'abc' });
    assert.equal(back.status, 302);
    assert.equal(back.headers.location, '/?google=signed_in');
    const me = (await browser.get('/api/auth/me').expect(200)).body.user;
    assert.equal(me.email, identity.email);

    // the state is single-use: replaying the same callback fails and does not sign anyone in
    const stranger = request.agent(app);
    const replay = await stranger.get('/api/auth/google/callback').query({ state: started.url.searchParams.get('state'), code: 'abc' });
    assert.match(decodeURIComponent(replay.headers.location), /auth_error=Google sign-in state is invalid/);
    assert.equal((await stranger.get('/api/auth/me')).body.user, null);
  });
});

test('AC-22 over HTTP a forged state, a cancelled consent and a missing configuration end on the page with a sentence', async () => {
  await withGoogleEnv(async () => {
    const app = buildApp(() => identityOf());
    const browser = request.agent(app);
    const started = await startFlow(browser);

    const forged = await browser.get('/api/auth/google/callback').query({ state: 'forged', code: 'abc' });
    assert.match(decodeURIComponent(forged.headers.location), /^\/\?auth_error=Google sign-in state is invalid/);
    assert.equal((await browser.get('/api/auth/me')).body.user, null);

    const second = request.agent(app);
    await startFlow(second);
    const cancelled = await second.get('/api/auth/google/callback').query({ error: 'access_denied', state: started.url.searchParams.get('state') });
    assert.match(decodeURIComponent(cancelled.headers.location), /auth_error=Google sign-in was cancelled/);

    const broken = createApp({
      pool, sessionStore: new session.MemoryStore(), sessionSecret: SECRET,
      google: { ...realGoogle, exchangeCode: async () => { throw new Error('network down'); }, fetchIdentity: async () => identityOf() },
    });
    const third = request.agent(broken);
    const flow = await startFlow(third);
    const failed = await third.get('/api/auth/google/callback').query({ state: flow.url.searchParams.get('state'), code: 'abc' });
    assert.match(decodeURIComponent(failed.headers.location), /auth_error=Google sign-in failed/);
  });

  const unconfigured = await startFlow(request.agent(buildApp(() => identityOf())));
  assert.equal(unconfigured.response.status, 503);
  const noCsrf = await request(buildApp(() => identityOf())).post('/api/auth/google/start').send({});
  assert.equal(noCsrf.status, 403);
});

test('AC-4 over HTTP only a signed-in student can start linking, and linking never merges accounts', async () => {
  await withGoogleEnv(async () => {
    let identity = identityOf();
    let nonce;
    const app = buildApp(() => ({ ...identity, nonce }));

    const anonymous = request.agent(app);
    assert.equal((await startFlow(anonymous, 'link')).response.status, 401);

    const browser = request.agent(app);
    const csrf = (await browser.get('/api/auth/csrf')).body.csrfToken;
    const email = `${unique('linker')}@example.edu`;
    await browser.post('/api/auth/register').set('X-CSRF-Token', csrf).send({ email, password: 'a long example password' }).expect(201);
    const started = await startFlow(browser, 'link');
    assert.equal(started.response.status, 200);
    nonce = started.url.searchParams.get('nonce');
    identity = identityOf({ email: `${unique('different')}@example.edu` });

    const usersBefore = await count('users');
    const back = await browser.get('/api/auth/google/callback').query({ state: started.url.searchParams.get('state'), code: 'abc' });
    assert.equal(back.headers.location, '/?google=linked');
    assert.equal(await count('users'), usersBefore);
    assert.equal((await browser.get('/api/auth/me')).body.user.email, email);

    // another browser tries the same link flow while signed out: refused, nobody is signed in
    const intruder = request.agent(app);
    const copy = await intruder.get('/api/auth/google/callback').query({ state: started.url.searchParams.get('state'), code: 'abc' });
    assert.match(decodeURIComponent(copy.headers.location), /auth_error=/);
    assert.equal((await intruder.get('/api/auth/me')).body.user, null);
  });
});

test('AC-4 a link flow is refused when the browser is no longer signed in as the student who started it', async () => {
  await withGoogleEnv(async () => {
    let nonce;
    const app = buildApp(() => ({ ...identityOf(), nonce }));
    const browser = request.agent(app);
    const csrf = (await browser.get('/api/auth/csrf')).body.csrfToken;
    const signedUp = await browser.post('/api/auth/register').set('X-CSRF-Token', csrf)
      .send({ email: `${unique('drift')}@example.edu`, password: 'a long example password' }).expect(201);
    const started = await startFlow(browser, 'link');
    nonce = started.url.searchParams.get('nonce');

    await browser.post('/api/auth/logout').set('X-CSRF-Token', signedUp.body.csrfToken).expect(204);
    const after = await browser.get('/api/auth/google/callback').query({ state: started.url.searchParams.get('state'), code: 'abc' });
    assert.match(decodeURIComponent(after.headers.location), /auth_error=/);
  });
});

test('AC-20 a student who already linked one Google account cannot have a second one attached by email', async () => {
  const email = `${unique('twice')}@example.edu`;
  await authService.register(pool, { email, password: 'a long example password' });
  await authService.signInWithGoogle(pool, inputOf(), googleReturning(identityOf({ email })));
  await assert.rejects(
    authService.signInWithGoogle(pool, inputOf(), googleReturning(identityOf({ email }))),
    refused(409, /already linked to another Google account/),
  );
});

test('AC-4 completing a link as somebody other than the student who started it is refused', async () => {
  const started = authService.startGoogleAuth({ mode: 'link', userId: 'starter', clientId: 'client-id', redirectUri: REDIRECT });
  const input = inputOf({ state: started.expected.state, expected: { ...started.expected, nonce: 'nonce-1' } });
  await assert.rejects(authService.completeGoogleLink(pool, 'somebody-else', input, googleReturning(identityOf())), refused(401));
  await assert.rejects(authService.completeGoogleLink(pool, undefined, input, googleReturning(identityOf())), refused(401));
});

test('AC-19 an unexpected database error during Google sign-in is not swallowed', async () => {
  const broken = { query: async () => { throw new Error('database is down'); } };
  await assert.rejects(
    authService.signInWithGoogle(broken, inputOf(), googleReturning(identityOf())),
    /database is down/,
  );
});
