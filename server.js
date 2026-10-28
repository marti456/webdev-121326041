'use strict';

require('dotenv').config();
const { Pool } = require('pg');
const { migrate } = require('./src/data/schema');
const { createApp } = require('./src/http/app');

const start = async () => {
  if (process.env.NODE_ENV === 'production' && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
    throw new Error('Set SESSION_SECRET to a random value of at least 32 characters in production.');
  }
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a PostgreSQL connection string.');

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(pool);

  const app = createApp({
    pool,
    sessionSecret: process.env.SESSION_SECRET ?? 'development-only-secret-change-before-deploy',
    publicBaseUrl: process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
    staticDir: process.env.NODE_ENV === 'production' ? 'dist' : undefined,
  });
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

  const port = Number(process.env.PORT ?? 3000);
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Study Groups API listening on http://localhost:${port}`);
  });

  const close = async () => {
    server.close();
    await pool.end();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
};

start().catch((error) => {
  console.error('Could not start Study Groups:', error.message);
  process.exitCode = 1;
});
