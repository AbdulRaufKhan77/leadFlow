import { readFileSync } from 'node:fs';
import { Router } from 'express';
import { Lead } from '../models/Lead.js';
import { Company } from '../models/Company.js';
import { AppError } from '../middleware/error.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validation.middleware.js';
import { leadIdParamsSchema } from '../validators/lead.validator.js';
import { markReplied } from '../services/inbox.service.js';

// Only mounted when DEMO_MODE=true (see app.js).

// ---------------------------------------------------------------------------
// GET /demo: the customer's side, a sample business website with an enquiry form.
// It posts to the demo company's form (POST /api/forms/<formKey>/leads), exactly like a
// real website would. The demo database has one company, created by `npm run demo:reset`.
// ---------------------------------------------------------------------------

// Read on first use, not at startup: this file is only loaded on a server, but on Vercel
// every module loads on every cold start, and a missing file must not break the whole API.
let template;
const demoTemplate = () => (template ??= readFileSync(new URL('../../demo/index.html', import.meta.url), 'utf8'));

export const demoPageRoutes = Router();

demoPageRoutes.get('/', async (req, res) => {
  const company = await Company.findOne().sort({ createdAt: 1 }).lean();
  if (!company) {
    res.status(503).type('text').send('No demo company yet. Run "npm run demo:reset" in backend/, then reload this page.');
    return;
  }
  res.type('html').send(
    demoTemplate()
      .replaceAll('{{BUSINESS_NAME}}', escapeHtml(company.name))
      .replaceAll('{{FORM_KEY}}', encodeURIComponent(company.formKey)),
  );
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
  const lead = await Lead.findOne({ _id: req.validated.params.id, companyId: req.user.companyId }).lean();
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  if (lead.repliedAt) throw new AppError(409, 'ALREADY_REPLIED', 'This lead has already replied');

  await markReplied(lead, 'Re: your enquiry (demo reply)');
  res.json({ data: await Lead.findById(lead._id).lean() });
});

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
