import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import * as dashboardService from '../services/dashboard.service.js';

// Read-only data for the dashboard. Handlers are inline because each is a single call.
const router = Router();
router.use(requireAuth);

// GET /api/dashboard/attention -> { replied: [...], hot: [...], waiting: [...] }
router.get('/attention', async (req, res) => {
  res.json({ data: await dashboardService.getAttention(req.user.companyId) });
});

// GET /api/dashboard/stats?days=7 (1-365)
router.get(
  '/stats',
  validate({ query: z.strictObject({ days: z.coerce.number().int().min(1).max(365).default(7) }) }),
  async (req, res) => {
    res.json({ data: await dashboardService.getStats(req.user.companyId, req.validated.query.days) });
  },
);

export default router;
