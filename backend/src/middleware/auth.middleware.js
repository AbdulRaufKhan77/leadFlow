import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';
import { userForToken } from '../services/auth.service.js';
import { companyForApiKey } from '../services/company.service.js';

export const SESSION_COOKIE = 'lf_session';

// Protects the admin endpoints. Two ways in:
//   1. Dashboard: the lf_session cookie set by POST /api/auth/login
//   2. Scripts/Postman: the X-API-Key header with the company's API key
// Sets req.user = { id, name, email, role, companyId, companyName }. Every route uses
// req.user.companyId to decide whose data it reads or changes.
//
// Website forms don't log in: they use POST /api/forms/:formKey/leads (routes/form.routes.js).
export async function requireAuth(req, res, next) {
  const apiKey = req.get('X-API-Key');
  if (apiKey) {
    const company = await companyForApiKey(apiKey);
    if (!company) throw new AppError(401, 'UNAUTHORIZED', 'Invalid API key');
    req.user = { id: null, name: 'API key', role: 'owner', companyId: String(company._id), companyName: company.name };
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

// Use after requireAuth: only the company's owner may continue (settings, API key).
// The API key counts as the owner: whoever holds it already has full access.
export function requireOwner(req, res, next) {
  if (req.user?.role !== 'owner') throw new AppError(403, 'OWNER_ONLY', 'Only the company owner can do this');
  next();
}
