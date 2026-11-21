'use strict';

const { readFile } = require('node:fs/promises');
const { join } = require('node:path');

const seedGroups = async (pool) => {
  const seeds = [
    {
      id: 'group-web-platforms',
      slug: 'web-platforms-accessibility',
      course: 'Web Development',
      topic: 'Accessible forms',
      summary: 'Practice accessible form validation and keyboard navigation.',
      daysAhead: 2,
    },
    {
      id: 'group-database-systems',
      slug: 'database-systems-indexes',
      course: 'Database Systems',
      topic: 'Indexes and query plans',
      summary: 'Compare query plans and discuss when indexes help.',
      daysAhead: 4,
    },
    {
      id: 'group-web-testing',
      slug: 'web-development-api-testing',
      course: 'Web Development',
      topic: 'API testing',
      summary: 'Work through a small API testing exercise together.',
      daysAhead: 6,
    },
  ];

  for (const group of seeds) {
    const meetingAt = new Date(Date.now() + group.daysAhead * 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO study_groups
         (id, slug, course, topic, public_summary, meeting_at, capacity)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (slug) DO NOTHING`,
      [group.id, group.slug, group.course, group.topic, group.summary, meetingAt, 8],
    );
  }
};

const migrate = async (pool) => {
  const migrationFiles = [
    '../../migrations/001_initial_schema.sql',
    '../../migrations/002_google_identities.sql',
  ];
  for (const migrationFile of migrationFiles) {
    const sql = await readFile(join(__dirname, migrationFile), 'utf8');
    await pool.query(sql);
  }
  await seedGroups(pool);
};

module.exports = { migrate, seedGroups };
