import { readFileSync } from 'node:fs';
import { Router } from 'express';
import { env } from '../config/env.js';
import { Lead } from '../models/Lead.js';
import { AppError } from '../middleware/error.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validation.middleware.js';
import { leadIdParamsSchema } from '../validators/lead.validator.js';
import { markReplied } from '../services/inbox.service.js';

// Only mounted when DEMO_MODE=true (see app.js).

// ---------------------------------------------------------------------------
// GET /demo: the customer's side, a sample business website with an enquiry form.
// It posts to the public POST /api/leads, exactly like a real website would.
// ---------------------------------------------------------------------------

const template = readFileSync(new URL('../../demo/index.html', import.meta.url), 'utf8');

export const demoPageRoutes = Router();

demoPageRoutes.get('/', (req, res) => {
  res.type('html').send(template.replaceAll('{{BUSINESS_NAME}}', escapeHtml(env.businessName)));
});

// ---------------------------------------------------------------------------
// Demo helpers for the dashboard (logged-in users only).
// ---------------------------------------------------------------------------

export const demoApiRoutes = Router();
demoApiRoutes.use(requireAuth);

// POST /api/demo/leads/:id/simulate-reply
// Pretends the lead answered a follow-up email. Runs the same code as a real reply
// detected in the inbox: follow-ups stop and sales gets the "<name> replied!" email.
demoApiRoutes.post('/leads/:id/simulate-reply', validate({ params: leadIdParamsSchema }), async (req, res) => {
  const lead = await Lead.findById(req.validated.params.id).lean();
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  if (lead.repliedAt) throw new AppError(409, 'ALREADY_REPLIED', 'This lead has already replied');

  await markReplied(lead, 'Re: your enquiry (demo reply)');
  res.json({ data: await Lead.findById(lead._id).lean() });
});

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
