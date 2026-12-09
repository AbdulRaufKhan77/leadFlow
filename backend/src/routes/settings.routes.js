import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth, requireOwner } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { isAiEnabled } from '../services/ai.service.js';
import * as companyService from '../services/company.service.js';
import { aiUsage } from '../services/aiUsage.service.js';

// The logged-in user's company settings. Everyone in the company can see them;
// only the owner can change them or make a new API key.
const router = Router();
router.use(requireAuth);

const MAX_DELAY_MINUTES = 30 * 24 * 60; // 30 days

const settingsBody = z
  .strictObject({
    name: z.string().trim().min(1, 'Business name is required').max(100),
    description: z.string().trim().max(1000),
    salesEmails: z
      .array(z.string().trim().toLowerCase().pipe(z.email({ message: 'Invalid email address' })))
      .max(5, 'At most 5 emails')
      .transform((emails) => [...new Set(emails)]),
    followUpsEnabled: z.boolean(),
    followUpDelaysMinutes: z
      .array(z.number().int().min(1).max(MAX_DELAY_MINUTES, 'A follow-up can be at most 30 days after the lead arrived'))
      .min(1, 'Add at least one follow-up')
      .max(3, 'At most 3 follow-ups')
      .refine((delays) => delays.every((d, i) => i === 0 || d > delays[i - 1]), 'Each follow-up must come after the one before'),
  })
  .partial();

// What GET and PATCH return. aiUsage: { used, limit, month } AI calls this month (limit 0 = none).
async function settingsResponse(company) {
  return { data: companyService.settingsView(company, env.publicBaseUrl), aiEnabled: isAiEnabled(), aiUsage: await aiUsage(company) };
}

// GET /api/settings -> { data: settings, aiEnabled, aiUsage }
router.get('/', async (req, res) => {
  const company = await companyService.getCompany(req.user.companyId);
  if (!company) throw new AppError(404, 'NOT_FOUND', 'Company not found');
  res.json(await settingsResponse(company));
});

// PATCH /api/settings (owner) { name?, description?, salesEmails?, followUpsEnabled?, followUpDelaysMinutes? }
// Follow-up changes apply to new leads. Turning follow-ups off also stops the ones already planned.
router.patch('/', requireOwner, validate({ body: settingsBody }), async (req, res) => {
  const company = await companyService.updateSettings(req.user.companyId, req.validated.body);
  res.json(await settingsResponse(company));
});

// POST /api/settings/api-key (owner) -> { data: { apiKey } }. The old key stops working at once.
// This is the only time the new key is shown.
router.post('/api-key', requireOwner, async (req, res) => {
  const apiKey = await companyService.rotateApiKey(req.user.companyId);
  res.json({ data: { apiKey } });
});

export default router;
