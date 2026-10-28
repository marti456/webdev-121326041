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
