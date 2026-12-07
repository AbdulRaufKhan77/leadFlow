import { Router } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { AppError } from '../middleware/error.middleware.js';
import { drainDueEvents } from '../services/automation.service.js';
import { checkInboxOnce } from '../services/inbox.service.js';

// GET /api/cron/tick: runs the background work once. For serverless hosting (Vercel), where
// nothing runs between requests. A scheduler (cron-job.org, Vercel Cron) calls it every minute
// with "Authorization: Bearer <CRON_SECRET>". Off (404) unless CRON_SECRET is set.
//
// Safe to call often or twice at once: each job is claimed atomically, so it only runs once.
const router = Router();

const JOB_BUDGET_MS = 40_000; // stay well inside the function's time limit (60s)

router.get('/tick', async (req, res) => {
  if (!env.cronSecret) throw new AppError(404, 'NOT_FOUND', 'Route not found');
  if (!sameSecret(req.get('authorization') ?? '', `Bearer ${env.cronSecret}`)) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or wrong cron secret');
  }

  const jobsRun = await drainDueEvents(JOB_BUDGET_MS);
  let inbox = 'off';
  try {
    inbox = (await checkInboxOnce()) ? 'checked' : 'off';
  } catch (err) {
    console.error('[cron] inbox check failed:', err.message);
    inbox = `failed: ${err.message}`;
  }
  res.json({ data: { jobsRun, inbox } });
});

// Compares hashes so the comparison takes the same time whatever the input.
function sameSecret(given, expected) {
  const hash = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

export default router;
