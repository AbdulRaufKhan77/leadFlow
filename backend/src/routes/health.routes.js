import { Router } from 'express';
import { checkDatabase } from '../config/database.js';

const router = Router();

// GET /api/health
// 200 when the API and database are both fine, 503 when the database is unreachable.
router.get('/', async (req, res) => {
  const dbUp = await checkDatabase();
  res.status(dbUp ? 200 : 503).json({
    status: dbUp ? 'ok' : 'degraded',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    // On Vercel: the git commit this deployment runs, to check which version is live.
    ...(process.env.VERCEL_GIT_COMMIT_SHA && { version: process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) }),
    services: {
      api: 'up',
      database: dbUp ? 'up' : 'down',
    },
  });
});

export default router;
