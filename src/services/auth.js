'use strict';

const argon2 = require('argon2');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { AppError } = require('../errors');
const { createUser, findUserByEmail, findGoogleIdentity, linkGoogleIdentity } = require('../data/users');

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
  const validPassword = user && typeof password === 'string'
    ? await verifyPassword(user.password_hash, password)
    : false;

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

module.exports = { register, signIn, linkGoogle, issueMcpToken, verifyMcpToken };
