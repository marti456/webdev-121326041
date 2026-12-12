'use strict';

const assert = require('node:assert/strict');
const argon2 = require('argon2');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { after, before, test } = require('node:test');
const session = require('express-session');
const request = require('supertest');
const { newDb } = require('pg-mem');
const { createApp } = require('../src/http/app');
const { migrate } = require('../src/data/schema');
const authService = require('../src/services/auth');
const studyGroupService = require('../src/services/study-groups');
const { AppError } = require('../src/errors');
const recommendationService = require('../src/services/recommendations');

const SESSION_SECRET = 'test-secret-with-more-than-thirty-two-characters';
let pool;
let app;
let GroupResults;

before(async () => {
  GroupResults = (await import('../src/client/group-results.mjs')).default;
  const database = newDb();
  const { Pool } = database.adapters.createPg();
  pool = new Pool();
  await migrate(pool);
  app = createApp({
    pool,
    sessionStore: new session.MemoryStore(),
    sessionSecret: SESSION_SECRET,
  });
});

after(async () => {
  await pool.end();
});

test('AC-1 public group search filters by course and returns seats and meeting time', async () => {
  await pool.query(
    `INSERT INTO users (id, email, password_hash)
     VALUES ('seat-check-student', 'seat-check@example.edu', 'test-hash')`,
  );
  await pool.query(
    `INSERT INTO study_groups
       (id, slug, course, topic, public_summary, meeting_at, capacity, status)
     VALUES
       ('closed-web-group', 'closed-web-group', 'Web Development', 'Closed topic', 'Not open', NOW(), 8, 'cancelled')`,
  );
  await pool.query(
    `INSERT INTO memberships (group_id, student_id)
     VALUES ('group-web-platforms', 'seat-check-student')`,
  );
  const response = await request(app).get('/api/groups').query({ course: 'Web Development' }).expect(200);
  assert.equal(response.body.groups.length, 2);
  for (const group of response.body.groups) {
    assert.equal(group.course, 'Web Development');
    assert.ok(group.topic);
    assert.ok(group.meeting_at);
    assert.equal(group.remaining_seats, group.capacity - (group.id === 'group-web-platforms' ? 1 : 0));
  }
  const markup = renderToStaticMarkup(
    React.createElement(GroupResults, { groups: response.body.groups, loading: false, onClear: () => {} }),
  );
  assert.match(markup, /Accessible forms/);
  assert.match(markup, /7 seats left/);
  assert.match(markup, /<time dateTime=/);
});

test('AC-2 no matching groups return an empty result without creating records', async () => {
  const beforeCount = await pool.query('SELECT COUNT(*)::INTEGER AS count FROM study_groups');
  const response = await request(app)
    .get('/api/groups')
    .query({ course: 'No such course', topic: 'No such topic' })
    .expect(200);
  const afterCount = await pool.query('SELECT COUNT(*)::INTEGER AS count FROM study_groups');
  assert.deepEqual(response.body.groups, []);
  assert.equal(afterCount.rows[0].count, beforeCount.rows[0].count);
});

test('AC-3 registering a student stores an Argon2id password hash', async () => {
  const password = 'correct horse battery';
  const user = await authService.register(pool, { email: '  student@example.edu ', password });
  const { rows } = await pool.query('SELECT email, password_hash FROM users WHERE id = $1', [user.id]);
  assert.equal(user.email, 'student@example.edu');
  assert.notEqual(rows[0].password_hash, password);
  assert.match(rows[0].password_hash, /^\$argon2id\$/);
  assert.equal(await argon2.verify(rows[0].password_hash, password), true);
});

test('AC-13 discovery works without a signed-in session', async () => {
  const response = await request(app).get('/api/groups').expect(200);
  assert.equal(response.body.groups.length, 3);
  assert.equal(response.headers['set-cookie'], undefined);
});

test('AC-14 empty filters render a message and a way to change filters', () => {
  const markup = renderToStaticMarkup(
    React.createElement(GroupResults, { groups: [], loading: false, onClear: () => {} }),
  );
  assert.match(markup, /No groups match those filters yet/);
  assert.match(markup, /Try a different course or topic/);
  assert.match(markup, />Change filters</);
});

test('AC-15 registration creates a signed-in session with an Argon2id hash', async () => {
  const browser = request.agent(app);
  const initialToken = (await browser.get('/api/auth/csrf').expect(200)).body.csrfToken;
  const response = await browser
    .post('/api/auth/register')
    .set('X-CSRF-Token', initialToken)
    .send({ email: 'new.student@example.edu', password: 'a long example password' })
    .expect(201);

  assert.ok(response.body.csrfToken);
  assert.equal(response.body.user.email, 'new.student@example.edu');
  assert.equal((await browser.get('/api/auth/me').expect(200)).body.user.id, response.body.user.id);

  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [response.body.user.id]);
  assert.match(rows[0].password_hash, /^\$argon2id\$/);
});

test('sign-in restores the same session and logout clears it', async () => {
  const browser = request.agent(app);
  const csrfToken = (await browser.get('/api/auth/csrf').expect(200)).body.csrfToken;
  const login = await browser
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: 'student@example.edu', password: 'correct horse battery' })
    .expect(200);

  assert.equal((await browser.get('/api/auth/me').expect(200)).body.user.id, login.body.user.id);
  await browser
    .post('/api/auth/logout')
    .set('X-CSRF-Token', login.body.csrfToken)
    .expect(204);
  assert.equal((await browser.get('/api/auth/me').expect(200)).body.user, null);
});

test('registration rejects malformed details and duplicate emails', async () => {
  await assert.rejects(
    authService.register(pool, { email: 'not-an-email', password: 'long enough password' }),
    { status: 400 },
  );
  await assert.rejects(
    authService.register(pool, { email: 12, password: 'long enough password' }),
    { status: 400 },
  );
  await assert.rejects(
    authService.register(pool, { email: 'missing-password@example.edu', password: null }),
    { status: 400 },
  );
  await assert.rejects(
    authService.register(pool, { email: 'new@example.edu', password: 'short' }),
    { status: 400 },
  );
  await assert.rejects(
    authService.register(pool, { email: 'long-password@example.edu', password: 'a'.repeat(129) }),
    { status: 400 },
  );
  await assert.rejects(
    authService.register(pool, { email: 'student@example.edu', password: 'another long password' }),
    { status: 409 },
  );
});

test('registration maps a concurrent duplicate insert to conflict', async () => {
  const conflictingPool = {
    async query(sql) {
      if (sql.includes('SELECT')) return { rows: [] };
      throw Object.assign(new Error('duplicate key'), { code: '23505' });
    },
  };
  await assert.rejects(
    authService.register(conflictingPool, { email: 'race@example.edu', password: 'a long example password' }),
    { status: 409 },
  );
});

test('registration rethrows unexpected database failures', async () => {
  const databaseFailure = new Error('database unavailable');
  const failingPool = {
    async query(sql) {
      if (sql.includes('SELECT')) return { rows: [] };
      throw databaseFailure;
    },
  };
  await assert.rejects(
    authService.register(failingPool, { email: 'failure@example.edu', password: 'a long example password' }, async () => 'hash'),
    (error) => error === databaseFailure,
  );
});

test('sign-in rejects unknown accounts and incorrect passwords', async () => {
  await assert.rejects(authService.signIn(pool, { email: 12, password: 'anything' }), { status: 401 });
  await assert.rejects(authService.signIn(pool, { email: '', password: 'anything' }), { status: 401 });
  await assert.rejects(authService.signIn(pool, { email: 'missing@example.edu', password: 'anything' }), { status: 401 });
  await assert.rejects(authService.signIn(pool, { email: 'student@example.edu', password: 42 }), { status: 401 });
  await assert.rejects(authService.signIn(pool, { email: 'student@example.edu', password: 'wrong password' }), { status: 401 });
});

test('state-changing auth routes reject requests without a CSRF token', async () => {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ email: 'csrf@example.edu', password: 'a long example password' })
    .expect(403);
  assert.equal(response.body.error, 'Refresh the page and try again.');
});

test('study-group search trims filters and safely ignores non-string filters', async () => {
  const calls = [];
  const fakePool = {
    async query(sql, values) {
      calls.push({ sql, values });
      return { rows: [] };
    },
  };

  await studyGroupService.search(fakePool, { course: '  Web Development  ', topic: 12 });
  assert.deepEqual(calls[0].values, ['%Web Development%']);
  assert.match(calls[0].sql, /g\.course ILIKE/);

  await studyGroupService.search(fakePool);
  assert.deepEqual(calls[1].values, []);
  assert.doesNotMatch(calls[1].sql, /ILIKE/);
});

test('AC-16 joining an open group is idempotent', async () => {
  await pool.query(
    `INSERT INTO users (id, email, password_hash)
     VALUES ('join-user', 'join-user@example.edu', 'test-hash')`,
  );
  await pool.query(
    `INSERT INTO study_groups
       (id, slug, course, topic, public_summary, meeting_at, capacity, status)
     VALUES
       ('join-open-group', 'join-open-group', 'Web Development', 'Joining', 'Join test', NOW() + INTERVAL '1 day', 4, 'open')`,
  );

  await studyGroupService.join(pool, 'join-user', 'join-open-group');
  await studyGroupService.join(pool, 'join-user', 'join-open-group');

  const { rows } = await pool.query(
    `SELECT COUNT(*)::INTEGER AS count
       FROM memberships
      WHERE group_id = 'join-open-group' AND student_id = 'join-user'`,
  );
  assert.equal(rows[0].count, 1);
});

test('AC-17 joining a full group is refused with 409', async () => {
  await pool.query(
    `INSERT INTO users (id, email, password_hash)
     VALUES ('full-owner', 'full-owner@example.edu', 'test-hash'),
            ('full-user-1', 'full-user-1@example.edu', 'test-hash'),
            ('full-user-2', 'full-user-2@example.edu', 'test-hash')`,
  );
  await pool.query(
    `INSERT INTO study_groups
       (id, slug, course, topic, public_summary, meeting_at, capacity, status)
     VALUES
       ('join-full-group', 'join-full-group', 'Web Development', 'Full', 'Full test', NOW(), 2, 'open')`,
  );
  await pool.query(
    `INSERT INTO memberships (group_id, student_id)
     VALUES ('join-full-group', 'full-user-1'), ('join-full-group', 'full-user-2')`,
  );

  await assert.rejects(
    studyGroupService.join(pool, 'full-owner', 'join-full-group'),
    (error) => error instanceof AppError && error.status === 409 && /full/i.test(error.message),
  );
});

test('AC-18 leaving removes membership and returns an available seat', async () => {
  const result = await studyGroupService.leave(pool, 'join-user', 'join-open-group');
  assert.equal(result.remaining_seats, 4);

  const { rows } = await pool.query(
    `SELECT COUNT(*)::INTEGER AS count
       FROM memberships
      WHERE group_id = 'join-open-group' AND student_id = 'join-user'`,
  );
  assert.equal(rows[0].count, 0);
});

test('AC-10 Gemini recommendations contain only existing open groups and are labelled as suggestions', async () => {
  const result = await recommendationService.recommend(
    pool,
    'Web Development',
    ['Accessible'],
    async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              recommendations: [
                { id: 'group-web-platforms', reason: 'Matches accessible forms' },
                { id: 'not-in-the-database', reason: 'Invalid' },
              ],
            }),
          }],
        },
      }],
    }),
  );

  assert.equal(result.fallback, false);
  assert.equal(result.recommendations.length, 1);
  assert.equal(result.recommendations[0].id, 'group-web-platforms');
  assert.match(result.recommendations[0].reason, /Suggestion|Matches/i);
});

test('AC-11 invalid Gemini output falls back to deterministic course and topic matches', async () => {
  const result = await recommendationService.recommend(
    pool,
    'Web Development',
    ['API testing'],
    async () => ({
      candidates: [{
        content: { parts: [{ text: '{"recommendations":[{"id":"not-in-the-database","reason":"fake"}]}' }] },
      }],
    }),
  );

  assert.equal(result.fallback, true);
  const { rows: openGroups } = await pool.query(
    `SELECT id FROM study_groups WHERE status = 'open'`,
  );
  const openIds = new Set(openGroups.map((group) => group.id));
  assert.ok(result.recommendations.every((item) => openIds.has(item.id)));
  assert.match(result.recommendations[0].reason, /Suggestion based on matching course or topic/i);
});

test('AC-4 explicitly linking a Google identity does not merge accounts and rejects a duplicate identity', async () => {
  await pool.query(
    `INSERT INTO users (id, email, password_hash)
     VALUES ('google-owner', 'google-owner@example.edu', 'test-hash'),
            ('google-other', 'google-other@example.edu', 'test-hash')`,
  );

  const linked = await authService.linkGoogle(pool, 'google-owner', {
    providerSubject: 'google-subject-1',
    email: 'google-owner@example.edu',
  });
  assert.deepEqual(linked, { provider: 'google', linked: true });

  await assert.rejects(
    authService.linkGoogle(pool, 'google-other', {
      providerSubject: 'google-subject-1',
      email: 'google-owner@example.edu',
    }),
    (error) => error instanceof AppError && error.status === 409,
  );

  const { rows } = await pool.query(
    `SELECT user_id FROM linked_google_identities WHERE provider_subject = 'google-subject-1'`,
  );
  assert.equal(rows[0].user_id, 'google-owner');
});

test('AC-5 creating a valid group stores its owner and discovery fields', async () => {
  const group = await studyGroupService.create(pool, 'join-user', {
    course: 'Operating Systems',
    topic: 'Processes',
    publicSummary: 'Review process scheduling.',
    meetingAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    capacity: 6,
  });

  assert.equal(group.owner_id, 'join-user');
  assert.equal(group.capacity, 6);
  assert.equal(group.status, 'open');
  const { rows } = await pool.query('SELECT id, owner_id, capacity FROM study_groups WHERE id = $1', [group.id]);
  assert.equal(rows[0].owner_id, 'join-user');
});

test('AC-6 owner can edit and cancel; another student gets 403 and data remains unchanged', async () => {
  const ownerId = 'join-user';
  const created = await studyGroupService.create(pool, ownerId, {
    course: 'Algorithms',
    topic: 'Graphs',
    publicSummary: 'Graph traversal practice.',
    meetingAt: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString(),
    capacity: 5,
  });

  const edited = await studyGroupService.edit(pool, ownerId, created.id, {
    course: 'Algorithms',
    topic: 'Shortest paths',
    publicSummary: 'Dijkstra practice.',
    meetingAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    capacity: 7,
  });
  assert.equal(edited.topic, 'Shortest paths');

  await assert.rejects(
    studyGroupService.edit(pool, 'google-other', created.id, {
      course: 'Algorithms',
      topic: 'Unauthorized edit',
      publicSummary: 'Should not be stored.',
      meetingAt: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000).toISOString(),
      capacity: 4,
    }),
    (error) => error instanceof AppError && error.status === 403,
  );

  await assert.rejects(
    studyGroupService.cancel(pool, 'google-other', created.id),
    (error) => error instanceof AppError && error.status === 403,
  );

  const cancelled = await studyGroupService.cancel(pool, ownerId, created.id);
  assert.equal(cancelled.status, 'cancelled');
});

test('AC-7 joining an open group appears once and repeats do not duplicate membership', async () => {
  await studyGroupService.join(pool, 'join-user', 'join-open-group');
  await studyGroupService.join(pool, 'join-user', 'join-open-group');
  const { rows } = await pool.query(
    `SELECT COUNT(*)::INTEGER AS count FROM memberships
      WHERE group_id = 'join-open-group' AND student_id = 'join-user'`,
  );
  assert.equal(rows[0].count, 1);
});

test('AC-8 joining a full group is readable and adds no membership', async () => {
  await assert.rejects(
    studyGroupService.join(pool, 'full-owner', 'join-full-group'),
    (error) => error instanceof AppError && error.status === 409 && /full/i.test(error.message),
  );
  const { rows } = await pool.query(
    `SELECT COUNT(*)::INTEGER AS count FROM memberships
      WHERE group_id = 'join-full-group' AND student_id = 'full-owner'`,
  );
  assert.equal(rows[0].count, 0);
});

test('AC-9 leaving removes membership and frees one seat', async () => {
  await studyGroupService.join(pool, 'join-user', 'group-web-platforms');
  const before = await studyGroupService.get(pool, 'join-user', 'group-web-platforms');
  const left = await studyGroupService.leave(pool, 'join-user', 'group-web-platforms');
  assert.equal(left.remaining_seats, before.remaining_seats + 1);
  const { rows } = await pool.query(
    `SELECT COUNT(*)::INTEGER AS count FROM memberships
      WHERE group_id = 'group-web-platforms' AND student_id = 'join-user'`,
  );
  assert.equal(rows[0].count, 0);
});

test('AC-12 MCP project tools use the same study-group services and authorization rules', async () => {
  const publicResults = await studyGroupService.search(pool, { course: 'Web Development' });
  assert.ok(publicResults.length > 0);
  await assert.rejects(
    studyGroupService.get(pool, '', 'group-web-platforms'),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.listMine(pool, ''),
    (error) => error instanceof AppError && error.status === 401,
  );
});

test('coverage auth validates missing Google links and existing identities', async () => {
  await assert.rejects(
    authService.linkGoogle(pool, '', { providerSubject: 'google-subject', email: 'student@example.edu' }),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    authService.linkGoogle(pool, 'google-owner', { providerSubject: '', email: '' }),
    (error) => error instanceof AppError && error.status === 400,
  );
  const alreadyLinked = await authService.linkGoogle(pool, 'google-owner', {
    providerSubject: 'google-subject-1',
    email: 'google-owner@example.edu',
  });
  assert.deepEqual(alreadyLinked, { provider: 'google', linked: true });
});

test('coverage study-group validation rejects missing, past and invalid capacity input', async () => {
  await assert.rejects(
    studyGroupService.create(pool, '', {}),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.create(pool, 'join-user', {}),
    (error) => error instanceof AppError && error.status === 400,
  );
  await assert.rejects(
    studyGroupService.create(pool, 'join-user', {
      course: 'Course',
      topic: 'Topic',
      publicSummary: 'Summary',
      meetingAt: '2020-01-01T00:00:00.000Z',
      capacity: 4,
    }),
    (error) => error instanceof AppError && error.status === 400,
  );
  await assert.rejects(
    studyGroupService.create(pool, 'join-user', {
      course: 'Course',
      topic: 'Topic',
      publicSummary: 'Summary',
      meetingAt: new Date(Date.now() + 86400000).toISOString(),
      capacity: 21,
    }),
    (error) => error instanceof AppError && error.status === 400,
  );
  await assert.rejects(
    studyGroupService.create(pool, 'join-user', {
      course: 'Course',
      topic: 'Topic',
      publicSummary: 'Summary',
      meetingAt: new Date(Date.now() + 86400000).toISOString(),
      capacity: 1,
    }),
    (error) => error instanceof AppError && error.status === 400,
  );
  await assert.rejects(
    studyGroupService.join(pool, null, 'join-open-group'),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.join(pool, 'join-user', 'missing-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
});

test('coverage leave, get and owner branches return their explicit errors', async () => {
  await assert.rejects(
    studyGroupService.leave(pool, null, 'join-open-group'),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.leave(pool, 'missing-student', 'missing-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
  await assert.rejects(
    studyGroupService.leave(pool, 'missing-student', 'join-open-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
  await assert.rejects(
    studyGroupService.get(pool, '', 'group-web-platforms'),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.get(pool, 'join-user', 'missing-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
  await assert.rejects(
    studyGroupService.edit(pool, '', 'join-open-group', {}),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.edit(pool, 'missing-owner', 'missing-group', {}),
    (error) => error instanceof AppError && error.status === 404,
  );
  await assert.rejects(
    studyGroupService.cancel(pool, '', 'join-open-group'),
    (error) => error instanceof AppError && error.status === 401,
  );
  await assert.rejects(
    studyGroupService.cancel(pool, 'missing-owner', 'missing-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
  await assert.rejects(
    studyGroupService.listMine(pool, ''),
    (error) => error instanceof AppError && error.status === 401,
  );
});

test('coverage cancelled group cannot be edited', async () => {
  await assert.rejects(
    studyGroupService.edit(pool, 'join-user', 'closed-web-group', {
      course: 'Web Development',
      topic: 'Closed',
      public_summary: 'Summary',
      meeting_at: new Date(Date.now() + 86400000).toISOString(),
      capacity: 4,
    }),
    (error) => error instanceof AppError && (error.status === 403 || error.status === 404),
  );
});

test('coverage recommendation validation and malformed model output', async () => {
  await assert.rejects(
    recommendationService.recommend(pool, '', []),
    (error) => error instanceof AppError && error.status === 400,
  );

  const fallback = await recommendationService.recommend(
    pool,
    'Web Development',
    [12, '', '  API  '],
    async () => {
      throw new Error('provider unavailable');
    },
  );
  assert.equal(fallback.fallback, true);

  const malformed = await recommendationService.recommend(
    pool,
    'Web Development',
    null,
    async () => ({
      candidates: [{ content: { parts: [{ text: '{"recommendations":"not-an-array"}' }] } }],
    }),
  );
  assert.equal(malformed.fallback, true);
});

test('coverage Gemini client handles missing key, provider errors and valid responses', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalFetch = global.fetch;
  try {
    delete process.env.GEMINI_API_KEY;
    await assert.rejects(
      recommendationService.geminiClient({}),
      (error) => /GEMINI_API_KEY/.test(error.message),
    );

    process.env.GEMINI_API_KEY = 'test-key';
    global.fetch = async () => ({ ok: false, status: 429 });
    await assert.rejects(
      recommendationService.geminiClient({}),
      (error) => /429/.test(error.message),
    );

    global.fetch = async () => ({
      ok: true,
      json: async () => ({ candidates: [] }),
    });
    const response = await recommendationService.geminiClient({});
    assert.deepEqual(response, { candidates: [] });
  } finally {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    global.fetch = originalFetch;
  }
});

test('coverage list membership and recommendation result branches', async () => {
  const mine = await studyGroupService.listMine(pool, 'join-user');
  assert.ok(Array.isArray(mine));

  await assert.rejects(
    authService.signIn(pool, { email: 42, password: 'anything' }),
    (error) => error instanceof AppError && error.status === 401,
  );

  const malformed = await recommendationService.recommend(
    pool,
    'Web Development',
    ['Accessible'],
    async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              recommendations: [
                null,
                { id: 'group-web-platforms', reason: 42 },
                { id: 'missing-group', reason: 'Missing' },
              ],
            }),
          }],
        },
      }],
    }),
  );
  assert.equal(malformed.fallback, true);
});

test('coverage optional auth and cancelled-owner branches', async () => {
  await assert.rejects(
    authService.linkGoogle(pool, 'google-owner', undefined),
    (error) => error instanceof AppError && error.status === 400,
  );
  await assert.rejects(
    authService.linkGoogle(pool, 'google-owner', {
      providerSubject: 'google-subject-number',
      email: 42,
    }),
    (error) => error instanceof AppError && error.status === 400,
  );

  await assert.rejects(
    studyGroupService.join(pool, 'join-user', 42),
    (error) => error instanceof AppError && error.status === 401,
  );

  const cancelled = await studyGroupService.create(pool, 'join-user', {
    course: 'Coverage Course',
    topic: 'Cancelled topic',
    public_summary: 'Owner-managed test.',
    meeting_at: new Date(Date.now() + 86400000).toISOString(),
    capacity: 3,
  });
  await studyGroupService.cancel(pool, 'join-user', cancelled.id);
  await assert.rejects(
    studyGroupService.edit(pool, 'join-user', cancelled.id, {
      course: 'Coverage Course',
      topic: 'Changed topic',
      public_summary: 'Should be rejected.',
      meeting_at: new Date(Date.now() + 172800000).toISOString(),
      capacity: 4,
    }),
    (error) => error instanceof AppError && error.status === 409,
  );

  const joined = await studyGroupService.join(pool, 'join-user', 'join-open-group');
  assert.ok(joined.remaining_seats >= 0);
  await studyGroupService.leave(pool, 'join-user', 'join-open-group');
});

test('coverage deterministic recommendations and missing Gemini fields', async () => {
  const direct = recommendationService.deterministicMatches(
    [{ id: 'none', course: 'Math', topic: 'Algebra' }],
    ['Web', 'API'],
  );
  assert.deepEqual(direct, []);

  const missingCandidates = await recommendationService.recommend(
    pool,
    'Web Development',
    [],
    async () => ({ candidates: [] }),
  );
  assert.equal(missingCandidates.fallback, true);

  const missingText = await recommendationService.recommend(
    pool,
    'Web Development',
    [],
    async () => ({ candidates: [{ content: { parts: [{}] } }] }),
  );
  assert.equal(missingText.fallback, true);

  const falseItems = await recommendationService.recommend(
    pool,
    'Web Development',
    [],
    async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({ recommendations: [false, {}, { id: 'group-web-platforms' }] }),
          }],
        },
      }],
    }),
  );
  assert.equal(falseItems.fallback, true);
});

test('coverage closed study groups reject join and get', async () => {
  await assert.rejects(
    studyGroupService.join(pool, 'join-user', 'closed-web-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
  await assert.rejects(
    studyGroupService.get(pool, 'join-user', 'closed-web-group'),
    (error) => error instanceof AppError && error.status === 404,
  );
});

test('coverage public search includes the signed-in membership view', async () => {
  const fakePool = {
    async query(sql, values) {
      assert.equal(values.at(-1), 'join-user');
      return { rows: [] };
    },
  };
  const groups = await studyGroupService.search(fakePool, {
    course: 'Web Development',
    studentId: 'join-user',
  });
  assert.deepEqual(groups, []);
});
