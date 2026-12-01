import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';

// Limits how many leads one IP address can submit: at most LEAD_RATE_LIMIT_MAX requests
// per LEAD_RATE_LIMIT_WINDOW_MINUTES. Stops bots and accidental loops from flooding the
// database (and the AI/email jobs every lead triggers).
//
// Counts are kept in memory: simple, but they reset on restart and aren't shared between
// several API instances. Behind a proxy (nginx, a load balancer), set TRUST_PROXY=true so
// req.ip is the visitor's address and not the proxy's.

const hits = new Map(); // ip -> { count, resetAt }

export function leadRateLimit(req, res, next) {
  const now = Date.now();
  const windowMs = env.leadRateLimitWindowMinutes * 60_000;

  let entry = hits.get(req.ip);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    hits.set(req.ip, entry);
  }
  entry.count++;

  if (entry.count > env.leadRateLimitMax) {
    const retryAfterSeconds = Math.ceil((entry.resetAt - now) / 1000);
    res.setHeader('Retry-After', retryAfterSeconds);
    throw new AppError(429, 'RATE_LIMITED', `Too many leads from this address. Try again in ${retryAfterSeconds}s`);
  }
  next();
}

// Forget expired entries now and then, so the map doesn't grow forever.
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of hits) if (entry.resetAt <= now) hits.delete(ip);
}, 60_000).unref();
