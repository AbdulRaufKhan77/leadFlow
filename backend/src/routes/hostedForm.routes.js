import { Router } from 'express';
import { companyForFormKey } from '../services/company.service.js';
import { LEAD_SOURCES } from '../models/Lead.js';

// GET /f/:formKey: a lead form hosted by LeadFlow, for businesses without a website (or as a
// link for Instagram, WhatsApp, Facebook, a QR code...). It shows the company's name and
// description and sends enquiries to POST /api/forms/:formKey/leads, like the website form.
//
// Channel tracking: /f/<formKey>?source=instagram saves the lead with source INSTAGRAM.
//
// The page is built here instead of read from a file: on Vercel, files next to the code
// aren't always deployed, and a missing file would break the whole API (see vercel.js).
const router = Router();

const FORM_KEY = /^fk_[\w-]{8,64}$/;
// Sources a link may set. EMAIL and MANUAL describe leads a person adds, not form submissions.
const LINK_SOURCES = LEAD_SOURCES.filter((source) => !['EMAIL', 'MANUAL'].includes(source));

router.get('/:formKey', async (req, res) => {
  res.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });

  const { formKey } = req.params;
  const company = FORM_KEY.test(formKey) ? await companyForFormKey(formKey) : null;
  if (!company) {
    res.status(404).type('html').send(notFoundPage());
    return;
  }

  const requested = String(req.query.source ?? '').toUpperCase();
  const source = LINK_SOURCES.includes(requested) ? requested : 'WEBSITE';
  res.type('html').send(formPage({ name: company.name, description: company.description, formKey, source }));
});

export default router;

// ---------------------------------------------------------------------------

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// JSON that is safe inside a <script> tag (no "</script>" or "<!--" can be formed).
function scriptJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

const STYLE = `
  :root { color-scheme: light; --ink: #1b1f3b; --muted: #5d6385; --line: #dfe3f3; --bg: #eef1fb;
    --brand: #4f46e5; --brand-2: #7c3aed; --error: #b42318; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: var(--ink);
    background: var(--bg); min-height: 100vh; display: flex; flex-direction: column; }
  .top { background: linear-gradient(100deg, var(--brand), var(--brand-2)); color: #fff; padding: 36px 20px 76px; text-align: center; }
  .top h1 { margin: 0; font-size: clamp(24px, 6vw, 32px); line-height: 1.2; letter-spacing: -.01em; }
  .top p { margin: 10px auto 0; max-width: 34em; opacity: .92; white-space: pre-line; }
  main { width: 100%; max-width: 480px; margin: -52px auto 0; padding: 0 16px 24px; flex: 1; }
  .card { background: #fff; border-radius: 18px; padding: 22px 20px; box-shadow: 0 10px 30px rgb(27 31 59 / .12); }
  .card h2 { margin: 0 0 2px; font-size: 20px; }
  .sub { margin: 0 0 8px; color: var(--muted); font-size: 15px; }
  label { display: block; font-size: 14px; font-weight: 600; margin: 14px 0 6px; }
  label small { font-weight: 400; color: var(--muted); }
  input, select, textarea { width: 100%; font: inherit; color: var(--ink); background: #fff;
    border: 1px solid var(--line); border-radius: 10px; padding: 12px; }
  textarea { min-height: 96px; resize: vertical; }
  input:focus, select:focus, textarea:focus { outline: 2px solid var(--brand); outline-offset: 1px; border-color: transparent; }
  .phone { display: grid; grid-template-columns: 104px 1fr; gap: 8px; }
  button { margin-top: 20px; width: 100%; padding: 14px; font: inherit; font-weight: 700; font-size: 17px; border: 0;
    border-radius: 12px; color: #fff; cursor: pointer; background: linear-gradient(100deg, var(--brand), var(--brand-2)); }
  button:disabled { opacity: .6; cursor: default; }
  .fine { font-size: 12px; color: var(--muted); margin: 12px 0 0; text-align: center; }
  .error { color: var(--error); font-size: 14px; margin: 12px 0 0; white-space: pre-line; }
  .thanks { text-align: center; padding: 16px 4px; }
  .thanks .big { font-size: 48px; }
  .thanks h2 { margin: 8px 0; }
  .thanks p { color: var(--muted); }
  .thanks a { color: var(--brand); font-weight: 600; }
  footer { text-align: center; font-size: 12px; color: var(--muted); padding: 8px 20px 24px; }
  footer a { color: inherit; }
`;

// Most common first for LeadFlow's users; anyone else types the full number with "+".
const COUNTRY_CODES = [
  ['+971', '🇦🇪 +971'], ['+966', '🇸🇦 +966'], ['+974', '🇶🇦 +974'], ['+968', '🇴🇲 +968'], ['+965', '🇰🇼 +965'],
  ['+973', '🇧🇭 +973'], ['+92', '🇵🇰 +92'], ['+91', '🇮🇳 +91'], ['+44', '🇬🇧 +44'], ['+1', '🇺🇸 +1'],
];

function formPage({ name, description, formKey, source }) {
  const title = escapeHtml(name);
  const options = COUNTRY_CODES.map(([code, text]) => `<option value="${code}">${text}</option>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#4f46e5">
<meta name="robots" content="noindex">
<title>Contact ${title}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="top">
  <h1>${title}</h1>
  ${description ? `<p>${escapeHtml(description)}</p>` : ''}
</header>

<main>
  <section class="card" aria-live="polite">
    <form id="enquiry" novalidate>
      <h2>Send us your enquiry</h2>
      <p class="sub">We'll get back to you shortly.</p>

      <label for="name">Your name</label>
      <input id="name" name="name" autocomplete="name" required maxlength="200">

      <label for="phone">Phone or WhatsApp</label>
      <div class="phone">
        <select id="cc" name="cc" aria-label="Country code">${options}</select>
        <input id="phone" name="phone" type="tel" autocomplete="tel-national" placeholder="50 123 4567">
      </div>

      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" placeholder="you@example.com">

      <label for="requirements">What are you looking for? <small>(optional)</small></label>
      <textarea id="requirements" name="requirements" maxlength="2000"></textarea>

      <p id="error" class="error" role="alert" hidden></p>
      <button id="submit">Send</button>
      <p class="fine">Your details are only used to reply to this enquiry.</p>
    </form>

    <div id="thanks" class="thanks" hidden>
      <div class="big">✅</div>
      <h2>Thank you, <span id="thanks-name"></span>!</h2>
      <p>${title} will be in touch soon.</p>
      <p><a href="" id="again">Send another enquiry</a></p>
    </div>
  </section>
</main>
<footer>Powered by LeadFlow</footer>

<script>
  const FORM_URL = ${scriptJson(`/api/forms/${formKey}/leads`)};
  const SOURCE = ${scriptJson(source)};
  const form = document.getElementById('enquiry');
  const errorBox = document.getElementById('error');
  const button = document.getElementById('submit');

  function showError(text) {
    errorBox.textContent = text;
    errorBox.hidden = false;
  }

  // "050 123 4567" + "+971" -> "+971501234567". A number typed with "+" is used as it is.
  function fullPhone(cc, typed) {
    const trimmed = typed.trim();
    if (trimmed.startsWith('+')) return '+' + trimmed.replace(/\\D/g, '');
    const digits = trimmed.replace(/\\D/g, '').replace(/^0+/, '');
    return digits ? cc + digits : '';
  }

  // An old message goes away as soon as the visitor fixes the form.
  form.addEventListener('input', () => { errorBox.hidden = true; });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const f = new FormData(form);
    const name = f.get('name').trim();
    const email = f.get('email').trim();
    const phone = fullPhone(f.get('cc'), f.get('phone'));
    const requirements = f.get('requirements').trim();
    if (!name) return showError('Please tell us your name.');
    if (!email && !phone) return showError('Please leave a phone number or an email so we can reach you.');

    const lead = { name, source: SOURCE };
    if (email) lead.email = email;
    if (phone) lead.phone = phone;
    if (requirements) lead.requirements = requirements;

    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      const res = await fetch(FORM_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lead) });
      // 409 = this enquiry already arrived: for the visitor, that's a success too.
      if (res.status === 201 || res.status === 409) {
        document.getElementById('thanks-name').textContent = name.split(' ')[0];
        form.hidden = true;
        document.getElementById('thanks').hidden = false;
        return;
      }
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) return showError('Too many enquiries from this connection. Please try again in a few minutes.');
      if (res.status === 400 && Array.isArray(body.error && body.error.details)) {
        return showError(body.error.details.map((d) => d.message).join('\\n'));
      }
      showError('Something went wrong. Please try again.');
    } catch {
      showError('No connection. Please check your internet and try again.');
    } finally {
      button.disabled = false;
      button.textContent = 'Send';
    }
  });

  document.getElementById('again').addEventListener('click', (e) => {
    e.preventDefault();
    form.reset();
    document.getElementById('thanks').hidden = true;
    form.hidden = false;
  });
</script>
</body>
</html>`;
}

function notFoundPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Form not found</title>
<style>${STYLE}</style>
</head>
<body>
<header class="top"><h1>Form not found</h1></header>
<main>
  <section class="card">
    <p>This form link doesn't work (anymore). Please check the link, or contact the business another way.</p>
  </section>
</main>
<footer>Powered by LeadFlow</footer>
</body>
</html>`;
}
