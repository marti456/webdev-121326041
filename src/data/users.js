'use strict';

const createUser = async (pool, { id, email, passwordHash }) => {
  const { rows } = await pool.query(
    `INSERT INTO users (id, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING id, email, password_hash`,
    [id, email, passwordHash],
  );
  return rows[0];
};

const findUserByEmail = async (pool, email) => {
  const { rows } = await pool.query(
    'SELECT id, email, password_hash FROM users WHERE email = $1',
    [email],
  );
  return rows[0] ?? null;
};

const findGoogleIdentity = async (pool, providerSubject) => {
  const { rows } = await pool.query(
    `SELECT provider_subject, user_id, email
       FROM linked_google_identities
      WHERE provider_subject = $1`,
    [providerSubject],
  );
  return rows[0] ?? null;
};

const linkGoogleIdentity = async (pool, { providerSubject, userId, email }) => {
  await pool.query(
    `INSERT INTO linked_google_identities (provider_subject, user_id, email)
     VALUES ($1, $2, $3)
     ON CONFLICT (provider_subject) DO NOTHING`,
    [providerSubject, userId, email],
  );
};

module.exports = { createUser, findUserByEmail, findGoogleIdentity, linkGoogleIdentity };
