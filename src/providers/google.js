'use strict';

const { AppError } = require('../errors');

// The one file that talks to Google's OAuth endpoints. It only moves data: deciding whether
// to trust the identity (state, nonce, audience) is the auth service's job (R6).

// Swaps the one-time authorization code for tokens. The client secret stays on the server.
const exchangeCode = async ({ code, clientId, clientSecret, redirectUri }) => {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new AppError(400, 'Google authorization could not be completed.');
  return response.json();
};

// Google checks the id_token's signature and expiry and returns its claims.
const fetchIdentity = async (idToken) => {
  const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new AppError(400, 'Google identity could not be verified.');
  return response.json();
};

module.exports = { exchangeCode, fetchIdentity };
