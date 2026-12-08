// Serverless (Vercel) entry point: src/vercel.js and GET /api/cron/tick.
//
//   npm test
//
// Uses its own database (leadflow_test_serverless, wiped at the start). Never your real data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

process.env.DEMO_MODE = 'true';
process.env.DEMO_MONGODB_URI = 'mongodb://localhost:27017/leadflow_test_serverless';
process.env.OPENAI_API_KEY = ''; // AI off: only "new lead" alert jobs, no OpenAI calls
process.env.SMTP_HOST = '';
process.env.IMAP_HOST = '';
process.env.CRON_SECRET = 'test-cron-secret';
process.env.LEAD_RATE_LIMIT_MAX = '1000';

const { env } = await import('../src/config/env.js');
const dbName = new URL(env.mongodbUri).pathname.slice(1);
if (!dbName.includes('test')) throw new Error(`Refusing to run tests on "${dbName}"`);

const { default: handler } = await import('../src/vercel.js');
const { disconnectDatabase } = await import('../src/config/database.js');
const { createCompany } = await import('../src/services/company.service.js');
const leadService = await import('../src/services/lead.service.js');
const { AutomationEvent } = await import('../src/models/AutomationEvent.js');
const { Company } = await import('../src/models/Company.js');

let server;
let base;
let company;
let apiKey;

before(async () => {
  // Like Vercel: its helpers put their own parsed copy of the query (with the rewrite's
  // "path") on the request before our handler runs.
  server = createServer((req, res) => {
    const query = {};
    for (const [key, value] of new URL(req.url, 'http://localhost').searchParams) {
      query[key] = key in query ? [query[key]].flat().concat(value) : value; // repeated key -> list
    }
    Object.defineProperty(req, 'query', { configurable: true, enumerable: true, get: () => query });
    return handler(req, res);
  }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;

  // The first request opens the database connection (like a cold start on Vercel).
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  await Company.db.dropDatabase();
  ({ company, apiKey } = await createCompany({ name: 'Serverless Homes', salesEmails: ['sales@serverless.test'] }));
});

after(async () => {
  server?.close();
  await Company.db.dropDatabase();
  await disconnectDatabase();
});

const tick = (authorization) => fetch(`${base}/api/cron/tick`, { headers: authorization ? { Authorization: authorization } : {} });

async function waitForDelivered(leadId, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const event = await AutomationEvent.findOne({ 'data.leadId': String(leadId), eventType: 'lead.notify_sales' }).lean();
    if (event?.status === 'DELIVERED') return event;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('the new-lead alert job did not run');
}

test('cron tick needs the secret', async () => {
  assert.equal((await tick()).status, 401);
  assert.equal((await tick('Bearer wrong')).status, 401);
  assert.equal((await tick('test-cron-secret')).status, 401); // "Bearer " is required

  const res = await tick('Bearer test-cron-secret');
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys((await res.json()).data).sort(), ['inbox', 'jobsRun']);
});

test('after a new lead, its jobs run straight away (no tick needed)', async () => {
  const res = await fetch(`${base}/api/forms/${company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Fast Fiona', email: 'fiona@example.com', source: 'WEBSITE' }),
  });
  assert.equal(res.status, 201);
  const event = await waitForDelivered((await res.json()).data.id);
  assert.match(event.result, /emailed sales@serverless\.test/);
});

test('the tick runs jobs that are waiting', async () => {
  // Created without a request, so nothing runs it until the tick.
  const lead = await leadService.createLead(company._id, { name: 'Waiting Walid', phone: '+971504444444', source: 'MANUAL' });
  const pending = await AutomationEvent.findOne({ 'data.leadId': String(lead._id) }).lean();
  assert.equal(pending.status, 'PENDING');

  const res = await tick('Bearer test-cron-secret');
  assert.equal(res.status, 200);
  assert.ok((await res.json()).data.jobsRun >= 1);
  await waitForDelivered(lead._id, 1000);
});

test('the dashboard and API still work through the Vercel handler', async () => {
  assert.equal((await fetch(`${base}/api/leads`)).status, 401);
  assert.equal((await fetch(`${base}/demo`)).status, 200);
});

test('the "path" query Vercel adds when rewriting /api/* is ignored', async () => {
  // The test server above also puts a Vercel-style copy of the query on req.query.
  for (const url of [
    '/api/dashboard/stats?days=7&path=dashboard%2Fstats',
    '/api/leads?page=1&limit=20&path=leads',
    '/api/leads?status=NEW&path=leads',
    '/api/automation-events?limit=5&path=automation-events',
  ]) {
    const res = await fetch(`${base}${url}`, { headers: { 'X-API-Key': apiKey } });
    assert.equal(res.status, 200, `${url}: ${await res.clone().text()}`);
  }
  // Vercel may also split a multi-part path into a list: ?path=dashboard&path=stats
  const split = await fetch(`${base}/api/dashboard/stats?days=7&path=dashboard&path=stats`, { headers: { 'X-API-Key': apiKey } });
  assert.equal(split.status, 200, await split.clone().text());

  // Other unknown keys, and a "path" that isn't the request's own path, are still rejected.
  for (const url of ['/api/leads?colour=red', '/api/leads?path=something-else']) {
    const bad = await fetch(`${base}${url}`, { headers: { 'X-API-Key': apiKey } });
    assert.equal(bad.status, 400, url);
  }
});

test('hosted form page /f/<formKey>: company name, form address and channel', async () => {
  await Company.updateOne({ _id: company._id }, { description: 'Villas & flats <b>in Dubai</b>' });

  const res = await fetch(`${base}/f/${company.formKey}?source=instagram`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  assert.ok(html.includes('<h1>Serverless Homes</h1>'));
  assert.ok(html.includes('Villas &amp; flats &lt;b&gt;in Dubai&lt;/b&gt;'), 'description is escaped');
  assert.ok(html.includes(`const FORM_URL = "/api/forms/${company.formKey}/leads"`));
  assert.ok(html.includes('const SOURCE = "INSTAGRAM"'));

  // Unknown or not-allowed sources fall back to WEBSITE.
  for (const query of ['', '?source=email', '?source=<script>']) {
    const page = await (await fetch(`${base}/f/${company.formKey}${query}`)).text();
    assert.ok(page.includes('const SOURCE = "WEBSITE"'), query);
  }
});

test('hosted form page escapes the company name', async () => {
  await Company.updateOne({ _id: company._id }, { name: '</script><script>alert(1)</script>' });
  const html = await (await fetch(`${base}/f/${company.formKey}`)).text();
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;'));
  await Company.updateOne({ _id: company._id }, { name: 'Serverless Homes' });
});

test('hosted form page: unknown or malformed form keys get a "not found" page', async () => {
  for (const key of ['fk_doesnotexist123', 'not-a-key', 'fk_<x>']) {
    const res = await fetch(`${base}/f/${encodeURIComponent(key)}`);
    assert.equal(res.status, 404, key);
    assert.match(await res.text(), /Form not found/);
  }
});

test('a lead sent like the hosted page does arrives with its channel', async () => {
  const res = await fetch(`${base}/api/forms/${company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Insta Ines', phone: '+971505555555', source: 'INSTAGRAM', requirements: 'Saw your post' }),
  });
  assert.equal(res.status, 201);
  const lead = await leadService.getLeadById(company._id, (await res.json()).data.id);
  assert.equal(lead.source, 'INSTAGRAM');
});

test('settings include the form page link', async () => {
  const { settingsView } = await import('../src/services/company.service.js');
  const view = settingsView(company, 'https://example.test');
  assert.equal(view.hostedFormUrl, `https://example.test/f/${company.formKey}`);
});
