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
