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

  // A demo group whose meeting has passed moves forward again, so the demo never empties (R4).
  for (const group of seeds) {
    const meetingAt = new Date(Date.now() + group.daysAhead * 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO study_groups
         (id, slug, course, topic, public_summary, meeting_at, capacity)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (slug) DO NOTHING`,
      [group.id, group.slug, group.course, group.topic, group.summary, meetingAt, 8],
    );
    await pool.query(
      'UPDATE study_groups SET meeting_at = $2 WHERE slug = $1 AND meeting_at < NOW()',
      [group.slug, meetingAt],
    );
  }
};

// Numbered files, applied in order and recorded in schema_migrations, so each runs once.
// A migration that has already run is never edited: a correction is a new numbered file.
const MIGRATIONS = [
  '001_initial_schema.sql',
  '002_google_identities.sql',
  '003_seats_taken.sql',
  '004_google_signin.sql',
];

// The names already applied. The first start creates the table; if the database is down,
// CREATE fails too and the error reaches server.js, which refuses to start.
const appliedMigrations = async (pool) => {
  try {
    const { rows } = await pool.query('SELECT name FROM schema_migrations');
    return new Set(rows.map((row) => row.name));
  } catch {
    await pool.query(
      `CREATE TABLE schema_migrations (
         name TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
       )`,
    );
    return new Set();
  }
};

const migrate = async (pool) => {
  const applied = await appliedMigrations(pool);
  for (const name of MIGRATIONS) {
    if (applied.has(name)) continue;
    const sql = await readFile(join(__dirname, '../../migrations', name), 'utf8');
    await pool.query(sql);
    await pool.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
  }
  await seedGroups(pool);
};

module.exports = { migrate, seedGroups };
