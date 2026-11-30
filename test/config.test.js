'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkEnv, missingEnv } = require('../src/config');

const good = { DATABASE_URL: 'postgres://localhost/x', SESSION_SECRET: 'a'.repeat(32) };

test('startup check passes when every required variable is set', () => {
  assert.equal(checkEnv(good), null);
  assert.deepEqual(missingEnv(good), []);
});

test('startup check names an empty SESSION_SECRET', () => {
  assert.equal(checkEnv({ ...good, SESSION_SECRET: '' }), 'missing SESSION_SECRET: see .env.example');
});

test('startup check names every missing variable', () => {
  assert.equal(checkEnv({}), 'missing DATABASE_URL, SESSION_SECRET: see .env.example');
  assert.deepEqual(missingEnv({ DATABASE_URL: '   ', SESSION_SECRET: 'x' }), ['DATABASE_URL']);
});

test('startup check refuses a short SESSION_SECRET only in production', () => {
  const short = { ...good, SESSION_SECRET: 'short' };
  assert.equal(checkEnv(short), null);
  assert.match(checkEnv({ ...short, NODE_ENV: 'production' }), /at least 32 characters/);
  assert.equal(checkEnv({ ...good, NODE_ENV: 'production' }), null);
});
