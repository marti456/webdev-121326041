'use strict';

const { AppError } = require('../errors');

// The one file that talks to Google's OAuth endpoints. It only moves data: deciding whether
// to trust the identity (state, nonce, audience) is the auth service's job (R6).

// The address the student is sent to, to sign in at Google. PKCE: only the hash of the secret
// verifier travels in this address; the verifier itself goes to Google in exchangeCode.
const buildAuthUrl = ({ clientId, redirectUri, state, nonce, codeChallenge }) => {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
};

// Swaps the one-time authorization code for tokens. The client secret stays on the server.
const exchangeCode = async ({ code, clientId, clientSecret, redirectUri, codeVerifier }) => {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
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

module.exports = { buildAuthUrl, exchangeCode, fetchIdentity };
