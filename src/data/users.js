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

const findUserById = async (pool, id) => {
  const { rows } = await pool.query('SELECT id, email FROM users WHERE id = $1', [id]);
  return rows[0] ?? null;
};

const findGoogleIdentityForUser = async (pool, userId) => {
  const { rows } = await pool.query(
    'SELECT provider_subject FROM linked_google_identities WHERE user_id = $1',
    [userId],
  );
  return rows[0] ?? null;
};

// A new person who signed up with Google: the user and the link to their Google identity are
// created together or not at all, so there is never a user nobody can sign in as.
const createGoogleUser = async (pool, { id, email, providerSubject }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO users (id, email, password_hash) VALUES ($1, $2, NULL)', [id, email]);
    await client.query(
      'INSERT INTO linked_google_identities (provider_subject, user_id, email) VALUES ($1, $2, $3)',
      [providerSubject, id, email],
    );
    await client.query('COMMIT');
    return { id, email };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  createUser,
  findUserByEmail,
  findUserById,
  findGoogleIdentity,
  findGoogleIdentityForUser,
  linkGoogleIdentity,
  createGoogleUser,
};
