'use strict';

const argon2 = require('argon2');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { AppError } = require('../errors');
const googleProvider = require('../providers/google');
const { createUser, findUserByEmail, findGoogleIdentity, linkGoogleIdentity } = require('../data/users');

// R8: the hash of a random value nobody knows. When the email has no account, the password is
// checked against this, so a wrong email takes as long as a wrong password and reveals nothing.
const NO_ACCOUNT_HASH = '$argon2id$v=19$m=65536,p=4,t=3$MHiQzCoa+rPDvVQKcaqiUg$bGttH31LJVwVW4rRN4mQ3hSI3GHSwDwE/HTFSVulCvs';

const normalizeEmail = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';

// limiter (R5): optional; the HTTP layer passes one per client address.
const register = async (pool, { email, password }, hashPassword = argon2.hash, { limiter, clientKey } = {}) => {
  if (limiter) {
    limiter.check(clientKey);
    limiter.hit(clientKey);
  }
  const normalizedEmail = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new AppError(400, 'Enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new AppError(400, 'Password must be between 12 and 128 characters.');
  }

  if (await findUserByEmail(pool, normalizedEmail)) {
    throw new AppError(409, 'An account with this email already exists.');
  }

  const passwordHash = await hashPassword(password, { type: argon2.argon2id });
  try {
    const user = await createUser(pool, {
      id: randomUUID(),
      email: normalizedEmail,
      passwordHash,
    });
    return { id: user.id, email: user.email };
  } catch (error) {
    if (error.code === '23505') {
      throw new AppError(409, 'An account with this email already exists.');
    }
    throw error;
  }
};

const signIn = async (pool, { email, password }, verifyPassword = argon2.verify, { limiter, clientKey } = {}) => {
  // Counts failures only, so a student who types the password right is never slowed down.
  if (limiter) limiter.check(clientKey);
  const normalizedEmail = normalizeEmail(email);
  const user = normalizedEmail ? await findUserByEmail(pool, normalizedEmail) : null;
  const passwordMatches = typeof password === 'string'
    && await verifyPassword(user ? user.password_hash : NO_ACCOUNT_HASH, password);
  const validPassword = Boolean(user) && passwordMatches;

  if (!validPassword) {
    if (limiter) limiter.hit(clientKey);
    throw new AppError(401, 'Email or password is incorrect.');
  }

  return { id: user.id, email: user.email };
};

const linkGoogle = async (pool, userId, identity) => {
  if (typeof userId !== 'string' || !userId) throw new AppError(401, 'Sign in to link Google.');
  const providerSubject = typeof identity?.providerSubject === 'string' ? identity.providerSubject.trim() : '';
  const email = typeof identity?.email === 'string' ? identity.email.trim().toLowerCase() : '';
  if (!providerSubject || !email) throw new AppError(400, 'Google identity information is incomplete.');

  const existing = await findGoogleIdentity(pool, providerSubject);
  if (existing && existing.user_id !== userId) {
    throw new AppError(409, 'This Google identity is already linked to another account.');
  }
  if (existing) return { provider: 'google', linked: true };

  await linkGoogleIdentity(pool, { providerSubject, userId, email });
  return { provider: 'google', linked: true };
};

// Finishes "Link Google" after Google redirects back (R6). The rules that decide whether to trust
// the answer live here: the state must match the one saved in the session (stops a forged
// callback), and the id_token must be for this app (aud) and this attempt (nonce).
const completeGoogleLink = async (pool, userId, input, google = googleProvider) => {
  const { state, code, expected, clientId, clientSecret, redirectUri } = input;
  if (!expected || typeof state !== 'string' || state !== expected.state) {
    throw new AppError(400, 'Google sign-in state is invalid.');
  }
  if (typeof code !== 'string') throw new AppError(400, 'Google did not return an authorization code.');
  if (!clientId || !clientSecret) throw new AppError(503, 'Google sign-in is not configured.');
  const tokens = await google.exchangeCode({ code, clientId, clientSecret, redirectUri });
  const identity = await google.fetchIdentity(tokens.id_token);
  if (identity.aud !== clientId || identity.nonce !== expected.nonce || typeof identity.sub !== 'string') {
    throw new AppError(400, 'Google identity is invalid.');
  }
  return linkGoogle(pool, userId, { providerSubject: identity.sub, email: identity.email });
};

// MCP token (R2): "<userId>.<HMAC-SHA256 of the id with SESSION_SECRET>". Only the server knows
// the secret, so a token cannot be forged for another user. Rotating SESSION_SECRET revokes all.
const mcpSignature = (userId, secret) => createHmac('sha256', secret).update(`mcp:${userId}`).digest('hex');

const issueMcpToken = (userId, secret) => {
  if (typeof userId !== 'string' || !userId) throw new AppError(401, 'Sign in to create an MCP token.');
  return `${userId}.${mcpSignature(userId, secret)}`;
};

const verifyMcpToken = (token, secret) => {
  const invalid = new AppError(401, 'Set MCP_TOKEN to a token from your account page, and SESSION_SECRET to the app secret.');
  if (typeof token !== 'string' || typeof secret !== 'string' || !secret) throw invalid;
  const dot = token.lastIndexOf('.');
  const userId = token.slice(0, dot);
  const supplied = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(mcpSignature(userId, secret));
  if (dot <= 0 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw invalid;
  return userId;
};

module.exports = { register, signIn, linkGoogle, completeGoogleLink, issueMcpToken, verifyMcpToken };
