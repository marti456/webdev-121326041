'use strict';

require('dotenv').config();
const { Pool } = require('pg');
const { migrate } = require('./src/data/schema');
const { createApp } = require('./src/http/app');
const { checkEnv } = require('./src/config');

const start = async () => {
  const problem = checkEnv();
  if (problem) throw new Error(problem);

  // A connection attempt gives up after 5 s instead of hanging the request.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  // When the database drops an idle connection, pg emits 'error' on the pool; without a
  // listener Node treats it as unhandled and the whole process exits. Log it and keep serving:
  // the next query reconnects, and /health reports 503 until the database is back.
  pool.on('error', (error) => console.error('Database connection lost:', error.message));
  await migrate(pool);

  const app = createApp({
    pool,
    sessionSecret: process.env.SESSION_SECRET,
    // Render sets RENDER_EXTERNAL_URL (https://<service>.onrender.com) on every web service.
    publicBaseUrl: process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000',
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
  console.error(error.message);
  process.exitCode = 1;
});
