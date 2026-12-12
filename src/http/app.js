'use strict';

const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const { AppError } = require('../errors');
const authService = require('../services/auth');
const studyGroupService = require('../services/study-groups');
const recommendationService = require('../services/recommendations');
const { createRateLimiter } = require('../services/rate-limit');

const COOKIE_NAME = 'study_groups.sid';
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

const createApp = ({ pool, sessionStore, sessionSecret, publicBaseUrl = 'http://localhost:3000', staticDir }) => {
  if (!pool) throw new Error('A PostgreSQL pool is required.');
  if (!sessionSecret || sessionSecret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters.');

  const app = express();
  // R5: 10 failed sign-ins, or 10 sign-ups, per client address in 15 minutes, then 429.
  // Behind Render's proxy req.ip is the real client because 'trust proxy' is set.
  const loginLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
  const signupLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
  const PgStore = connectPgSimple(session);
  app.disable('x-powered-by');
  // R14: the page loads only its own scripts and Google Fonts, cannot be framed, and sends
  // no referrer to other sites. Helmet would do the same; four headers do not need a dependency.
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; "
        + "font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'",
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  if (publicBaseUrl.startsWith('https://')) app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));
  app.use(session({
    name: COOKIE_NAME,
    secret: sessionSecret,
    store: sessionStore ?? new PgStore({ pool, tableName: 'user_sessions' }),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: publicBaseUrl.startsWith('https://'),
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }));

  const csrfToken = (req) => {
    if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    return req.session.csrfToken;
  };
  const requireCsrf = (req, _res, next) => {
    const supplied = req.get('x-csrf-token');
    const expected = req.session.csrfToken;
    if (typeof supplied !== 'string' || typeof expected !== 'string') {
      return next(new AppError(403, 'Refresh the page and try again.'));
    }
    const suppliedBytes = Buffer.from(supplied);
    const expectedBytes = Buffer.from(expected);
    if (suppliedBytes.length !== expectedBytes.length || !crypto.timingSafeEqual(suppliedBytes, expectedBytes)) {
      return next(new AppError(403, 'Refresh the page and try again.'));
    }
    return next();
  };
  const rotateSession = (req, user) => new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.user = user;
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
      return resolve(req.session.csrfToken);
    });
  });

  // Liveness and database check for Render and for people: 200 when the database answers, 503 when it does not.
  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'ok' });
    } catch (error) {
      console.error('Health check: database unreachable:', error.message);
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  app.get('/api/auth/csrf', (req, res) => res.json({ csrfToken: csrfToken(req) }));
  app.get('/api/auth/me', (req, res) => {
    if (!req.session.user) return res.json({ user: null });
    return res.json({ user: req.session.user });
  });
  app.post('/api/auth/register', requireCsrf, asyncRoute(async (req, res) => {
    const user = await authService.register(pool, req.body ?? {}, undefined, { limiter: signupLimiter, clientKey: req.ip });
    const token = await rotateSession(req, user);
    res.status(201).json({ user, csrfToken: token });
  }));
  app.post('/api/auth/login', requireCsrf, asyncRoute(async (req, res) => {
    const user = await authService.signIn(pool, req.body ?? {}, undefined, { limiter: loginLimiter, clientKey: req.ip });
    const token = await rotateSession(req, user);
    res.json({ user, csrfToken: token });
  }));
  app.post('/api/auth/logout', requireCsrf, (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'lax' });
      return res.status(204).end();
    });
  });
  // A token the MCP server accepts as this student (R2). Shown once; keep it like a password.
  app.post('/api/auth/mcp-token', requireCsrf, (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to create an MCP token.');
    res.status(201).json({ token: authService.issueMcpToken(req.session.user.id, sessionSecret) });
  });
  app.post('/api/auth/google/link/start', requireCsrf, (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to link Google.');
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) throw new AppError(503, 'Google sign-in is not configured.');
    const state = crypto.randomBytes(32).toString('hex');
    const nonce = crypto.randomBytes(32).toString('hex');
    req.session.googleLink = { state, nonce };
    const redirectUri = `${publicBaseUrl}/api/auth/google/link/callback`;
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    res.json({ url: url.toString() });
  });
  app.get('/api/auth/google/link/callback', asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to link Google.');
    const expected = req.session.googleLink;
    if (!expected || typeof req.query.state !== 'string' || req.query.state !== expected.state) {
      throw new AppError(400, 'Google sign-in state is invalid.');
    }
    if (typeof req.query.code !== 'string') throw new AppError(400, 'Google did not return an authorization code.');
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) throw new AppError(503, 'Google sign-in is not configured.');
    const redirectUri = `${publicBaseUrl}/api/auth/google/link/callback`;
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: req.query.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!tokenResponse.ok) throw new AppError(400, 'Google authorization could not be completed.');
    const tokens = await tokenResponse.json();
    const verifyResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!verifyResponse.ok) throw new AppError(400, 'Google identity could not be verified.');
    const identity = await verifyResponse.json();
    if (identity.aud !== clientId || identity.nonce !== expected.nonce || typeof identity.sub !== 'string') {
      throw new AppError(400, 'Google identity is invalid.');
    }
    await authService.linkGoogle(pool, req.session.user.id, {
      providerSubject: identity.sub,
      email: identity.email,
    });
    delete req.session.googleLink;
    res.redirect('/');
  }));
  app.get('/api/groups', asyncRoute(async (req, res) => {
    const groups = await studyGroupService.search(pool, {
      ...req.query,
      studentId: req.session.user?.id,
    });
    res.json({ groups });
  }));
  app.get('/api/groups/recommendations', asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to get recommendations.');
    const result = await recommendationService.recommend(
      pool,
      req.query.course,
      typeof req.query.topic === 'string' ? [req.query.topic] : [],
    );
    res.json(result);
  }));
  app.post('/api/groups/:id/join', requireCsrf, asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to join a study group.');
    const result = await studyGroupService.join(pool, req.session.user.id, req.params.id);
    res.status(200).json({ group: result, notice: 'You joined the study group.' });
  }));
  app.delete('/api/groups/:id/join', requireCsrf, asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to leave a study group.');
    const result = await studyGroupService.leave(pool, req.session.user.id, req.params.id);
    res.json({ group: result, notice: 'You left the study group.' });
  }));
  app.post('/api/groups', requireCsrf, asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to create a study group.');
    const group = await studyGroupService.create(pool, req.session.user.id, req.body);
    res.status(201).json({ group });
  }));
  app.patch('/api/groups/:id', requireCsrf, asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to edit a study group.');
    const group = await studyGroupService.edit(pool, req.session.user.id, req.params.id, req.body);
    res.json({ group });
  }));
  app.post('/api/groups/:id/cancel', requireCsrf, asyncRoute(async (req, res) => {
    if (!req.session.user) throw new AppError(401, 'Sign in to cancel a study group.');
    const group = await studyGroupService.cancel(pool, req.session.user.id, req.params.id);
    res.json({ group });
  }));

  if (staticDir) app.use(express.static(staticDir));
  app.use((req, res) => res.status(404).json({ error: 'The requested page was not found.' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof AppError) return res.status(error.status).json({ error: error.message });
    if (error.status === 400) return res.status(400).json({ error: 'The request could not be read.' });
    if (error.status === 413) return res.status(413).json({ error: 'The request is too large.' });
    // Full details go to the server log only; the user gets one sentence.
    console.error('Request failed:', error.stack ?? error);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
};

module.exports = { createApp };
