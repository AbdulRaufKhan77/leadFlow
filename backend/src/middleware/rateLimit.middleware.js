import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';

// Per-IP request limits: at most `max` requests per `windowMinutes`, then 429.
//
// Counts are kept in memory: simple, but they reset on restart and aren't shared between
// several API instances. Behind a proxy (nginx, a load balancer), set TRUST_PROXY=true so
// req.ip is the visitor's address and not the proxy's.
function createRateLimit({ max, windowMinutes, message }) {
  const hits = new Map(); // ip -> { count, resetAt }

  // Forget expired entries now and then, so the map doesn't grow forever.
  setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of hits) if (entry.resetAt <= now) hits.delete(ip);
  }, 60_000).unref();

  return function rateLimit(req, res, next) {
    const now = Date.now();
    let entry = hits.get(req.ip);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMinutes * 60_000 };
      hits.set(req.ip, entry);
    }
    entry.count++;

    if (entry.count > max) {
      const retryAfterSeconds = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', retryAfterSeconds);
      throw new AppError(429, 'RATE_LIMITED', `${message} Try again in ${retryAfterSeconds}s`);
    }
    next();
  };
}

// Public lead submissions: stops bots and loops from flooding the DB (and the AI/email jobs).
export const leadRateLimit = createRateLimit({
  max: env.leadRateLimitMax,
  windowMinutes: env.leadRateLimitWindowMinutes,
  message: 'Too many leads from this address.',
});

// Login attempts: slows down password guessing.
export const loginRateLimit = createRateLimit({
  max: 10,
  windowMinutes: 15,
  message: 'Too many login attempts.',
});

// "Forgot password" emails: stops someone from flooding an inbox.
export const resetEmailRateLimit = createRateLimit({
  max: 5,
  windowMinutes: 15,
  message: 'Too many reset requests.',
});

// Using a link (reset password, accept invite): slows down guessing tokens.
export const linkRateLimit = createRateLimit({
  max: 20,
  windowMinutes: 15,
  message: 'Too many attempts.',
});

// Sign-ups: each one creates a company and sends an email.
export const signupRateLimit = createRateLimit({
  max: 5,
  windowMinutes: 60,
  message: 'Too many sign-ups from this address.',
});
