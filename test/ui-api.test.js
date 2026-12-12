'use strict';

// HTTP routes the screens use: My Groups, one group, and recommendations with group details.

const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const session = require('express-session');
const request = require('supertest');
const { newDb } = require('pg-mem');
const { createApp } = require('../src/http/app');
const { migrate } = require('../src/data/schema');
const studyGroupService = require('../src/services/study-groups');

let pool;
let app;

before(async () => {
  const { Pool } = newDb().adapters.createPg();
  pool = new Pool();
  await migrate(pool);
  app = createApp({ pool, sessionStore: new session.MemoryStore(), sessionSecret: 'ui-api-secret-with-more-than-thirty-two-chars' });
});

after(async () => {
  await pool.end();
});

// The service returns Date objects; over HTTP they arrive as ISO strings.
const asJson = (value) => JSON.parse(JSON.stringify(value));

const signUp = async (email) => {
  const browser = request.agent(app);
  const csrf = (await browser.get('/api/auth/csrf')).body.csrfToken;
  const response = await browser.post('/api/auth/register').set('X-CSRF-Token', csrf)
    .send({ email, password: 'a long example password' }).expect(201);
  return { browser, csrf: response.body.csrfToken, user: response.body.user };
};

test('AC-12 the HTTP twins of get_study_group and list_my_study_groups use the same services and rules', async () => {
  await request(app).get('/api/me/groups').expect(401);
  await request(app).get('/api/groups/group-web-platforms').expect(401);

  const { browser, csrf, user } = await signUp('ui-api@example.edu');
  await browser.post('/api/groups/group-web-platforms/join').set('X-CSRF-Token', csrf).expect(200);
  const mine = (await browser.get('/api/me/groups').expect(200)).body.groups;
  assert.deepEqual(mine, asJson(await studyGroupService.listMine(pool, user.id)));
  assert.deepEqual(mine.map((group) => group.id), ['group-web-platforms']);

  const one = (await browser.get('/api/groups/group-web-platforms').expect(200)).body.group;
  assert.deepEqual(one, asJson(await studyGroupService.get(pool, user.id, 'group-web-platforms')));
  await browser.get('/api/groups/no-such-group').expect(404);
});

test('AC-6 search marks the groups a signed-in student owns, so only the owner sees edit and cancel', async () => {
  const owner = await signUp('ui-owner@example.edu');
  const meetingAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  await owner.browser.post('/api/groups').set('X-CSRF-Token', owner.csrf)
    .send({ course: 'Owner course', topic: 'Owned', publicSummary: 'Mine', meetingAt, capacity: 3 }).expect(201);
  const other = await signUp('ui-other@example.edu');

  const asOwner = (await owner.browser.get('/api/groups').query({ course: 'Owner course' })).body.groups;
  const asOther = (await other.browser.get('/api/groups').query({ course: 'Owner course' })).body.groups;
  assert.equal(asOwner[0].is_owner, true);
  assert.equal(asOther[0].is_owner, false);
});

test('AC-10 recommendations name each suggested group from the database, not from the model', async () => {
  const { browser } = await signUp('ui-recommend@example.edu');
  const result = (await browser.get('/api/groups/recommendations')
    .query({ course: 'Web Development', topic: 'API' }).expect(200)).body;
  assert.equal(result.fallback, true);
  for (const item of result.recommendations) {
    assert.ok(item.course && item.topic && item.meeting_at && item.reason);
  }
});
