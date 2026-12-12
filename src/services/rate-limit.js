'use strict';

const { AppError } = require('../errors');

// Counts attempts per key (the client address) over a sliding window, in this process's
// memory. Enough for one Render instance; several instances would need a shared store.
const createRateLimiter = ({ limit, windowMs, now = Date.now }) => {
  const attempts = new Map();
  const recent = (key) => (attempts.get(key) ?? []).filter((time) => now() - time < windowMs);
  return {
    check(key) {
      if (recent(key).length >= limit) {
        throw new AppError(429, 'Too many attempts. Wait 15 minutes and try again.');
      }
    },
    hit(key) {
      attempts.set(key, [...recent(key), now()]);
    },
  };
};

module.exports = { createRateLimiter };
