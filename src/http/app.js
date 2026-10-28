'use strict';

const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const connectPgSimple = require('connect-pg-simple');
const { AppError } = require('../errors');
const authService = require('../services/auth');
const studyGroupService = require('../services/study-groups');

const COOKIE_NAME = 'study_groups.sid';
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

const createApp = ({ pool, sessionStore, sessionSecret, publicBaseUrl = 'http://localhost:3000', staticDir }) => {
  if (!pool) throw new Error('A PostgreSQL pool is required.');
  if (!sessionSecret || sessionSecret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters.');

  const app = express();
  const PgStore = connectPgSimple(session);
  app.disable('x-powered-by');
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

  app.get('/api/auth/csrf', (req, res) => res.json({ csrfToken: csrfToken(req) }));
  app.get('/api/auth/me', (req, res) => {
    if (!req.session.user) return res.json({ user: null });
    return res.json({ user: req.session.user });
  });
  app.post('/api/auth/register', requireCsrf, asyncRoute(async (req, res) => {
    const user = await authService.register(pool, req.body ?? {});
    const token = await rotateSession(req, user);
    res.status(201).json({ user, csrfToken: token });
  }));
  app.post('/api/auth/login', requireCsrf, asyncRoute(async (req, res) => {
    const user = await authService.signIn(pool, req.body ?? {});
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
  app.get('/api/groups', asyncRoute(async (req, res) => {
    const groups = await studyGroupService.search(pool, req.query);
    res.json({ groups });
  }));

  if (staticDir) app.use(express.static(staticDir));
  app.use((req, res) => res.status(404).json({ error: 'The requested page was not found.' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof AppError) return res.status(error.status).json({ error: error.message });
    if (error.status === 400) return res.status(400).json({ error: 'The request could not be read.' });
    console.error('Request failed:', error.message);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
};

module.exports = { createApp };
