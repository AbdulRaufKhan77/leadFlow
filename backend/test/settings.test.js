// Company settings: the Settings API, who may change what, and that background jobs
// (AI prompts, sales alerts, follow-ups) use each company's own settings.
//
//   npm test
//
// Uses its own database (leadflow_test_settings, wiped at the start) and a fake OpenAI server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// Fake OpenAI: records every prompt and answers in the shape the app asked for.
const prompts = [];
const fakeOpenAi = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const request = JSON.parse(body);
    prompts.push(request.messages[0].content);
    const answer =
      request.response_format.json_schema.name === 'lead_score'
        ? { score: 80, reason: 'Clear budget and timeline.' }
        : { subject: 'Your enquiry', body: 'Hi, shall we have a quick call?' };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] }));
  });
});
await new Promise((resolve) => fakeOpenAi.listen(0, resolve));

process.env.DEMO_MODE = 'false';
process.env.MONGODB_URI = process.env.TEST_SETTINGS_MONGODB_URI || 'mongodb://localhost:27017/leadflow_test_settings';
process.env.OPENAI_API_KEY = 'test-key';
process.env.OPENAI_BASE_URL = `http://localhost:${fakeOpenAi.address().port}`;
process.env.SMTP_HOST = ''; // emails are printed, not sent
process.env.IMAP_HOST = '';
process.env.LEAD_RATE_LIMIT_MAX = '1000';
process.env.CORS_ORIGINS = '';

const { env } = await import('../src/config/env.js');
const dbName = new URL(env.mongodbUri).pathname.slice(1);
if (!dbName.includes('test')) throw new Error(`Refusing to run tests on "${dbName}": the database name must contain "test"`);

const mongoose = (await import('mongoose')).default;
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { createApp } = await import('../src/app.js');
const { createCompany } = await import('../src/services/company.service.js');
const { createUser } = await import('../src/services/auth.service.js');
const { dispatchDueEvents } = await import('../src/services/automation.service.js');
const { AutomationEvent } = await import('../src/models/AutomationEvent.js');
const { Lead } = await import('../src/models/Lead.js');

let server;
let base;
const PASSWORD = 'correct-horse-battery';
const A = {}; // owner + member
const B = {}; // owner

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;

  A.company = (await createCompany({ name: 'Alpha Homes', salesEmails: ['sales@alpha.test'] })).company;
  B.company = (await createCompany({ name: 'Beta Motors', description: 'We sell used cars.', salesEmails: ['team@beta.test'] })).company;
  A.owner = await loginAs(A.company, 'owner@alpha.test', 'owner');
  A.member = await loginAs(A.company, 'member@alpha.test', 'member');
  B.owner = await loginAs(B.company, 'owner@beta.test', 'owner');
});

after(async () => {
  server?.close();
  fakeOpenAi.close();
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
});

async function loginAs(company, email, role) {
  await createUser({ companyId: company._id, email, name: email.split('@')[0], role, password: PASSWORD });
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

async function call(cookie, method, path, body, headers = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { Cookie: cookie, ...(body && { 'Content-Type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}

async function submitForm(company, lead) {
  const res = await fetch(`${base}/api/forms/${company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lead),
  });
  assert.equal(res.status, 201);
  return (await res.json()).data.id;
}

// Runs every job that is due now, as the dispatcher would.
async function runDueJobs() {
  await AutomationEvent.updateMany({ status: 'PENDING' }, { $set: { nextAttemptAt: new Date(0) } });
  await dispatchDueEvents();
  await dispatchDueEvents();
}

test('everyone in the company can see its settings, never the API key', async () => {
  for (const cookie of [A.owner, A.member]) {
    const { status, body } = await call(cookie, 'GET', '/settings');
    assert.equal(status, 200);
    assert.equal(body.data.name, 'Alpha Homes');
    assert.deepEqual(body.data.salesEmails, ['sales@alpha.test']);
    assert.deepEqual(body.data.followUpDelaysMinutes, [1440, 4320]);
    assert.equal(body.data.formUrl, `${env.publicBaseUrl}/api/forms/${A.company.formKey}/leads`);
    assert.equal(body.aiEnabled, true);
    assert.ok(!JSON.stringify(body).includes('apiKey'));
  }
});

test('only the owner can change settings or make a new API key', async () => {
  const patch = await call(A.member, 'PATCH', '/settings', { name: 'Hijacked' });
  assert.equal(patch.status, 403);
  assert.equal(patch.body.error.code, 'OWNER_ONLY');
  assert.equal((await call(A.member, 'POST', '/settings/api-key')).status, 403);
  assert.equal((await call(A.owner, 'GET', '/settings')).body.data.name, 'Alpha Homes');
});

test('the owner changes settings; bad values are refused', async () => {
  const ok = await call(A.owner, 'PATCH', '/settings', {
    name: 'Alpha Homes Dubai',
    description: 'Villas and apartments in Dubai.',
    salesEmails: ['Sales@Alpha.test', 'boss@alpha.test', 'sales@alpha.test'],
    followUpDelaysMinutes: [60, 1440],
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.name, 'Alpha Homes Dubai');
  assert.deepEqual(ok.body.data.salesEmails, ['sales@alpha.test', 'boss@alpha.test']); // lowercased, no duplicates
  assert.deepEqual(ok.body.data.followUpDelaysMinutes, [60, 1440]);

  // The dashboard header shows the new name.
  assert.equal((await call(A.member, 'GET', '/auth/me')).body.data.companyName, 'Alpha Homes Dubai');

  for (const bad of [
    { name: '' },
    { salesEmails: ['not-an-email'] },
    { followUpDelaysMinutes: [1440, 60] }, // out of order
    { followUpDelaysMinutes: [] },
    { followUpDelaysMinutes: [1, 2, 3, 4] },
    { followUpDelaysMinutes: [60 * 24 * 31] }, // over 30 days
    { formKey: 'fk_mine' }, // not a setting
  ]) {
    const res = await call(A.owner, 'PATCH', '/settings', bad);
    assert.equal(res.status, 400, `should refuse ${JSON.stringify(bad)}`);
  }

  // B's settings are untouched.
  assert.equal((await call(B.owner, 'GET', '/settings')).body.data.name, 'Beta Motors');
});

test('new leads use the company\'s follow-up timing; jobs use its name, description and sales emails', async () => {
  prompts.length = 0;
  const leadId = await submitForm(A.company, { name: 'Sara Khan', email: 'sara@example.com', source: 'WEBSITE', requirements: 'A villa' });
  const lead = await Lead.findById(leadId).lean();

  const followUps = await AutomationEvent.find({ 'data.leadId': leadId, eventType: 'lead.follow_up' }).sort({ nextAttemptAt: 1 }).lean();
  assert.deepEqual(
    followUps.map((e) => Math.round((e.nextAttemptAt - lead.createdAt) / 60_000)),
    [60, 1440],
  );

  await runDueJobs();
  const results = Object.fromEntries(
    (await AutomationEvent.find({ 'data.leadId': leadId }).lean()).map((e) => [`${e.eventType}#${e.data.followUpNumber ?? ''}`, e]),
  );
  assert.equal(results['lead.notify_sales#'].result, 'emailed sales@alpha.test, boss@alpha.test');
  assert.equal(results['lead.score#'].result, 'score 80 (HOT)');
  assert.equal(results['lead.follow_up#1'].result, 'follow-up #1 sent to sara@example.com');

  assert.ok(prompts.length >= 2);
  for (const prompt of prompts) {
    assert.match(prompt, /Alpha Homes Dubai/);
    assert.match(prompt, /Villas and apartments in Dubai\./);
    assert.doesNotMatch(prompt, /Beta Motors|used cars/);
  }
});

test('turning follow-ups off: no follow-ups for new leads, and planned ones are skipped', async () => {
  const before = await submitForm(B.company, { name: 'Early Lead', email: 'early@example.com', source: 'WEBSITE' });
  assert.equal(await AutomationEvent.countDocuments({ 'data.leadId': before, eventType: 'lead.follow_up' }), 2);

  assert.equal((await call(B.owner, 'PATCH', '/settings', { followUpsEnabled: false })).status, 200);

  const after = await submitForm(B.company, { name: 'Late Lead', email: 'late@example.com', source: 'WEBSITE' });
  assert.equal(await AutomationEvent.countDocuments({ 'data.leadId': after, eventType: 'lead.follow_up' }), 0);

  await runDueJobs();
  const planned = await AutomationEvent.find({ 'data.leadId': before, eventType: 'lead.follow_up' }).lean();
  for (const e of planned) assert.equal(e.result, 'skipped: follow-ups are off for this company (Settings)');
});

test('no sales emails: the alert job is skipped, not failed', async () => {
  assert.equal((await call(B.owner, 'PATCH', '/settings', { salesEmails: [] })).status, 200);
  const leadId = await submitForm(B.company, { name: 'Quiet Lead', phone: '+971503333333', source: 'WEBSITE' });
  await runDueJobs();
  const alert = await AutomationEvent.findOne({ 'data.leadId': leadId, eventType: 'lead.notify_sales' }).lean();
  assert.equal(alert.status, 'DELIVERED');
  assert.equal(alert.result, 'skipped: no sales email set (Settings)');
});

test('a new API key works at once and the old one stops working', async () => {
  const { apiKey: oldKey } = await createCompany({ name: 'Key Test Co' });
  const keyCompanyReq = (key) => fetch(`${base}/api/settings`, { headers: { 'X-API-Key': key } });
  assert.equal((await keyCompanyReq(oldKey)).status, 200);

  const rotated = await fetch(`${base}/api/settings/api-key`, { method: 'POST', headers: { 'X-API-Key': oldKey } });
  assert.equal(rotated.status, 200);
  const { apiKey: newKey } = (await rotated.json()).data;
  assert.match(newKey, /^lf_/);

  assert.equal((await keyCompanyReq(oldKey)).status, 401);
  const settings = await (await keyCompanyReq(newKey)).json();
  assert.equal(settings.data.name, 'Key Test Co');
});

test('any website may post to a form; other API calls stay limited to CORS_ORIGINS', async () => {
  const preflight = (path) =>
    fetch(`${base}${path}`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://some-business.example', 'Access-Control-Request-Method': 'POST' },
    });

  const form = await preflight(`/api/forms/${A.company.formKey}/leads`);
  assert.equal(form.headers.get('access-control-allow-origin'), '*');
  assert.equal(form.headers.get('access-control-allow-credentials'), null);

  const leads = await preflight('/api/leads');
  assert.equal(leads.headers.get('access-control-allow-origin'), null);
});

test('the unsubscribe page names the lead\'s own company', async () => {
  const lead = await Lead.findOne({ companyId: A.company._id, unsubscribeToken: { $exists: true } }).lean();
  assert.ok(lead, 'follow-up #1 above created an unsubscribe token');
  const html = await (await fetch(`${base}/api/unsubscribe/${lead.unsubscribeToken}`)).text();
  assert.match(html, /Alpha Homes Dubai/);
});
