import { Router } from 'express';
import { z } from 'zod';
import * as automationService from '../services/automation.service.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { EVENT_STATUSES } from '../models/AutomationEvent.js';

// Small debugging/ops API for the outbox. Handlers are inline because each is a single call.
const router = Router();
router.use(requireAuth); // logged-in user or API key; only that company's jobs

const listQuery = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(EVENT_STATUSES).optional(),
  leadId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid lead id').optional(),
});

const eventIdParams = z.object({ eventId: z.uuid() });

// GET /api/automation-events?status=FAILED&leadId=...
router.get('/', validate({ query: listQuery }), async (req, res) => {
  res.json(await automationService.listEvents(req.user.companyId, req.validated.query));
});

// POST /api/automation-events/:eventId/retry  (FAILED events only)
router.post('/:eventId/retry', validate({ params: eventIdParams }), async (req, res) => {
  const event = await automationService.retryEvent(req.user.companyId, req.validated.params.eventId);
  res.json({ data: event });
});

export default router;
