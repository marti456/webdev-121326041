'use strict';

// Variables the app cannot start without. GEMINI_API_KEY and the Google client are
// deliberately not here: the app still works without them (fallback search, password sign-in).
const REQUIRED = ['DATABASE_URL', 'SESSION_SECRET'];

const missingEnv = (env = process.env) =>
  REQUIRED.filter((name) => !env[name] || env[name].trim() === '');

// Returns a one-line problem description, or null when the environment is usable.
const checkEnv = (env = process.env) => {
  const missing = missingEnv(env);
  if (missing.length > 0) return `missing ${missing.join(', ')}: see .env.example`;
  if (env.NODE_ENV === 'production' && env.SESSION_SECRET.length < 32) {
    return 'SESSION_SECRET must be at least 32 characters in production: generate one with openssl rand -hex 32';
  }
  return null;
};

module.exports = { REQUIRED, missingEnv, checkEnv };
