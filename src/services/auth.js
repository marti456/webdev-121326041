'use strict';

const argon2 = require('argon2');
const { randomUUID } = require('node:crypto');
const { AppError } = require('../errors');
const { createUser, findUserByEmail } = require('../data/users');

const normalizeEmail = (email) => typeof email === 'string' ? email.trim().toLowerCase() : '';

const register = async (pool, { email, password }, hashPassword = argon2.hash) => {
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

const signIn = async (pool, { email, password }, verifyPassword = argon2.verify) => {
  const normalizedEmail = normalizeEmail(email);
  const user = normalizedEmail ? await findUserByEmail(pool, normalizedEmail) : null;
  const validPassword = user && typeof password === 'string'
    ? await verifyPassword(user.password_hash, password)
    : false;

  if (!validPassword) {
    throw new AppError(401, 'Email or password is incorrect.');
  }

  return { id: user.id, email: user.email };
};

module.exports = { register, signIn };
