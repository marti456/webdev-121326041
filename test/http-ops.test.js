'use strict';

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const session = require('express-session');
const request = require('supertest');
const { newDb } = require('pg-mem');
const { createApp } = require('../src/http/app');
const { migrate } = require('../src/data/schema');

const SESSION_SECRET = 'test-secret-with-more-than-thirty-two-characters';
const build = (pool) => createApp({ pool, sessionStore: new session.MemoryStore(), sessionSecret: SESSION_SECRET });
let pool;
let app;

before(async () => {
  const { Pool } = newDb().adapters.createPg();
  pool = new Pool();
  await migrate(pool);
  app = build(pool);
});

after(async () => {
  await pool.end();
});

test('health answers 200 with the database status when the database is reachable', async () => {
  const response = await request(app).get('/health').expect(200);
  assert.deepEqual(response.body, { status: 'ok', db: 'ok' });
});

test('health answers 503 when the database does not respond', async () => {
  const deadPool = { query: async () => { throw new Error('connect ECONNREFUSED'); } };
  const original = console.error;
  console.error = () => {};
  try {
    const response = await request(build(deadPool)).get('/health').expect(503);
    assert.deepEqual(response.body, { status: 'error', db: 'down' });
  } finally {
    console.error = original;
  }
});

test('an unknown page gets a one-line message, not a stack trace', async () => {
  const response = await request(app).get('/no-such-page').expect(404);
  assert.deepEqual(response.body, { error: 'The requested page was not found.' });
});

test('broken JSON gets a 400 sentence without file names or line numbers', async () => {
  const response = await request(app)
    .post('/api/groups')
    .set('Content-Type', 'application/json')
    .send('{"title": 12')
    .expect(400);
  assert.deepEqual(response.body, { error: 'The request could not be read.' });
  assert.doesNotMatch(response.text, /at |\.js:\d+/);
});

test('an oversized body gets a 413 sentence instead of a server error', async () => {
  const response = await request(app)
    .post('/api/groups')
    .set('Content-Type', 'application/json')
    .send(JSON.stringify({ text: 'x'.repeat(20 * 1024) }))
    .expect(413);
  assert.deepEqual(response.body, { error: 'The request is too large.' });
});
