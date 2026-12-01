import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';

// Protects the admin endpoints (read/edit leads, jobs) with one shared key:
//   X-API-Key: <API_KEY from backend/.env>
// Creating a lead (POST /api/leads) stays public so website forms can use it;
// it is protected by rate limiting instead (rateLimit.middleware.js).
//
// Never put API_KEY in website code: anyone can read it there.
export function requireApiKey(req, res, next) {
  const given = req.get('X-API-Key');
  if (!given) throw new AppError(401, 'UNAUTHORIZED', 'Missing X-API-Key header');
  if (!sameSecret(given, env.apiKey)) throw new AppError(401, 'UNAUTHORIZED', 'Invalid API key');
  next();
}

// Constant-time comparison, so response timing doesn't reveal how much of the key was right.
// Hashing first makes both sides the same length, which timingSafeEqual requires.
function sameSecret(a, b) {
  const hash = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}
