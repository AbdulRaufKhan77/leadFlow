import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';
import { userForToken } from '../services/auth.service.js';

export const SESSION_COOKIE = 'lf_session';

// Protects the admin endpoints. Two ways in:
//   1. Dashboard: the lf_session cookie set by POST /api/auth/login
//   2. Scripts/Postman: the X-API-Key header (API_KEY from backend/.env)
// Sets req.user = { id, name, email, role } (for the API key: { name: 'API key' }).
//
// Creating a lead (POST /api/leads) stays public so website forms can use it.
export async function requireAuth(req, res, next) {
  const apiKey = req.get('X-API-Key');
  if (apiKey) {
    if (!sameSecret(apiKey, env.apiKey)) throw new AppError(401, 'UNAUTHORIZED', 'Invalid API key');
    req.user = { id: null, name: 'API key', role: 'owner' };
    return next();
  }

  const user = await userForToken(readCookie(req, SESSION_COOKIE));
  if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Please log in');

  // Cookies are sent automatically by the browser, so a change request (POST/PATCH/DELETE)
  // must come from our own pages, not from another website (CSRF). SameSite=Lax already
  // blocks most of this; checking Origin closes the rest.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !isOwnOrigin(req)) {
    throw new AppError(403, 'FORBIDDEN', 'Request from an untrusted origin');
  }

  req.user = user;
  next();
}

function isOwnOrigin(req) {
  const origin = req.get('Origin');
  if (!origin) return true; // not sent by browsers for same-origin GET, and absent for non-browser clients
  return origin === `${req.protocol}://${req.get('host')}` || origin === env.publicBaseUrl;
}

// Minimal cookie reader (avoids the cookie-parser dependency).
export function readCookie(req, name) {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

// Constant-time comparison, so response timing doesn't reveal how much of the key was right.
function sameSecret(a, b) {
  const hash = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(a), hash(b));
}
