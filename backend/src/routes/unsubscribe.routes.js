import { Router } from 'express';
import { Lead } from '../models/Lead.js';
import { Company } from '../models/Company.js';

// Public unsubscribe link from follow-up emails: /api/unsubscribe/<token>
//
// GET only shows a page with a button. It doesn't unsubscribe, because email security
// scanners open every link in an email and would unsubscribe people by accident.
// POST unsubscribes. It's what the button sends, and what Gmail/Outlook send for their
// built-in one-click "Unsubscribe" (List-Unsubscribe-Post header).
const router = Router();

const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

router.get('/:token', async (req, res) => {
  const lead = await findLead(req.params.token);
  if (!lead) return page(res, 404, 'Link not valid', 'This unsubscribe link is not valid or has expired.');
  if (lead.unsubscribedAt) return page(res, 200, 'Unsubscribed', `You won't get any more emails from ${lead.companyName}.`);

  page(
    res,
    200,
    'Unsubscribe',
    `Stop receiving follow-up emails from ${lead.companyName}?`,
    `<form method="post"><button type="submit">Unsubscribe</button></form>`,
  );
});

router.post('/:token', async (req, res) => {
  const lead = await findLead(req.params.token);
  if (!lead) return page(res, 404, 'Link not valid', 'This unsubscribe link is not valid or has expired.');

  await Lead.updateOne({ _id: lead._id, unsubscribedAt: { $exists: false } }, { $set: { unsubscribedAt: new Date() } });
  console.log(`[unsubscribe] lead ${lead._id} unsubscribed`);
  page(res, 200, 'Unsubscribed', `Done. You won't get any more emails from ${lead.companyName}.`);
});

// The lead behind the link, plus its company's name for the page text.
async function findLead(token) {
  if (!TOKEN.test(token)) return null;
  const lead = await Lead.findOne({ unsubscribeToken: token }).select('_id companyId unsubscribedAt').lean();
  if (!lead) return null;
  const company = await Company.findById(lead.companyId).select('name').lean();
  return { ...lead, companyName: company?.name ?? 'us' };
}

// Tiny self-contained page. Only fixed text and the company name go in, escaped.
function page(res, status, title, message, extra = '') {
  res.status(status).type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; background: #f5f6f8; color: #1d2330; margin: 0; padding: 48px 16px; }
  main { max-width: 420px; margin: 0 auto; background: #fff; border: 1px solid #e3e6eb; border-radius: 10px; padding: 28px; text-align: center; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  button { margin-top: 16px; padding: 10px 22px; font: inherit; border: 0; border-radius: 8px; background: #2563eb; color: #fff; cursor: pointer; }
</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${extra}</main></body></html>`);
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export default router;
