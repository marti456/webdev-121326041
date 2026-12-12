'use strict';

const argon2 = require('argon2');
const { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const { AppError } = require('../errors');
const googleProvider = require('../providers/google');
const {
  createUser,
  findUserByEmail,
  findUserById,
  findGoogleIdentity,
  findGoogleIdentityForUser,
  linkGoogleIdentity,
  createGoogleUser,
} = require('../data/users');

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
  // A Google-only account has no password hash: check against the unknown hash, so it behaves
  // like "no password set" and can never be opened with an empty or guessed password.
  const passwordMatches = typeof password === 'string'
    && await verifyPassword(user?.password_hash ?? NO_ACCOUNT_HASH, password);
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

const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

// Step 1 of Google sign-in or linking. The service makes the three one-time secrets of the
// attempt: state (stops a forged callback), nonce (ties the id_token to this attempt) and the
// PKCE verifier (only we can finish the code exchange). The route keeps them in the session.
const startGoogleAuth = ({ mode, userId, clientId, redirectUri }, google = googleProvider) => {
  if (!clientId) throw new AppError(503, 'Google sign-in is not configured.');
  const linking = mode === 'link';
  if (linking && !userId) throw new AppError(401, 'Sign in to link Google.');
  const expected = {
    state: randomBytes(32).toString('hex'),
    nonce: randomBytes(32).toString('hex'),
    verifier: randomBytes(32).toString('base64url'),
    mode: linking ? 'link' : 'signin',
    userId: linking ? userId : undefined,
  };
  const codeChallenge = createHash('sha256').update(expected.verifier).digest('base64url');
  const url = google.buildAuthUrl({
    clientId, redirectUri, state: expected.state, nonce: expected.nonce, codeChallenge,
  });
  return { url, expected };
};

// Step 2: Google sent the student back. Decide whether to trust the answer (R6). The state must
// match the one saved in the session, the code is swapped for tokens together with the PKCE
// verifier, and the id_token must be for this app (aud) and this attempt (nonce), issued by
// Google and not expired. Returns what we need from it: the subject, the email, whether Google
// says the address is verified (tokeninfo sends the flag as the text "true").
const verifyGoogleCallback = async (input, google) => {
  const { state, code, expected, clientId, clientSecret, redirectUri } = input;
  if (!expected || typeof state !== 'string' || state !== expected.state) {
    throw new AppError(400, 'Google sign-in state is invalid.');
  }
  if (typeof code !== 'string') throw new AppError(400, 'Google did not return an authorization code.');
  if (!clientId || !clientSecret) throw new AppError(503, 'Google sign-in is not configured.');
  const tokens = await google.exchangeCode({ code, clientId, clientSecret, redirectUri, codeVerifier: expected.verifier });
  const identity = await google.fetchIdentity(tokens.id_token);
  const email = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
  const notExpired = Number(identity.exp) * 1000 > Date.now();
  if (identity.aud !== clientId || identity.nonce !== expected.nonce || typeof identity.sub !== 'string'
    || !GOOGLE_ISSUERS.has(identity.iss) || !notExpired || !email) {
    throw new AppError(400, 'Google identity is invalid.');
  }
  return {
    providerSubject: identity.sub,
    email,
    emailVerified: identity.email_verified === true || identity.email_verified === 'true',
  };
};

// Who is this Google identity? One person is one account, whichever way they sign in:
//  1. Google account already linked: that user.
//  2. Address not verified by Google: refused. Anyone can type someone else's address into a
//     Google profile, so an unverified address must never reach an existing account.
//  3. Verified address that already has an account (password): link Google to it.
//  4. Otherwise a new account, with no password.
const resolveGoogleUser = async (pool, identity) => {
  const known = await findGoogleIdentity(pool, identity.providerSubject);
  if (known) {
    const user = await findUserById(pool, known.user_id);
    return { user: { id: user.id, email: user.email }, outcome: 'signed_in' };
  }
  if (!identity.emailVerified) {
    throw new AppError(403, 'Google has not verified this email address, so it cannot be used to sign in.');
  }
  const local = await findUserByEmail(pool, identity.email);
  if (local) {
    if (await findGoogleIdentityForUser(pool, local.id)) {
      throw new AppError(409, 'This account is already linked to another Google account.');
    }
    await linkGoogleIdentity(pool, { providerSubject: identity.providerSubject, userId: local.id, email: identity.email });
    return { user: { id: local.id, email: local.email }, outcome: 'linked' };
  }
  const user = await createGoogleUser(pool, { id: randomUUID(), email: identity.email, providerSubject: identity.providerSubject });
  return { user, outcome: 'created' };
};

const signInWithGoogle = async (pool, input, google = googleProvider) => {
  const identity = await verifyGoogleCallback(input, google);
  try {
    return await resolveGoogleUser(pool, identity);
  } catch (error) {
    if (error.code !== '23505') throw error;
    // Two first sign-ins at the same moment: the other one created the account a moment ago.
    return resolveGoogleUser(pool, identity);
  }
};

// Finishes "Link Google" for a student who is already signed in. Linking is explicit, so it does
// not depend on the address matching; it only needs to be the same student who started it.
const completeGoogleLink = async (pool, userId, input, google = googleProvider) => {
  const identity = await verifyGoogleCallback(input, google);
  if (input.expected.userId && input.expected.userId !== userId) {
    throw new AppError(401, 'Sign in as the student who started linking Google.');
  }
  return linkGoogle(pool, userId, { providerSubject: identity.providerSubject, email: identity.email });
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

module.exports = {
  register, signIn, linkGoogle, startGoogleAuth, signInWithGoogle, completeGoogleLink, issueMcpToken, verifyMcpToken,
};
