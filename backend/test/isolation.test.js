// Company isolation: two companies use the same LeadFlow; neither may see or change the
// other's leads, jobs or stats, through any route.
//
//   npm test
//
// Uses its own database (leadflow_test, wiped at the start). Never your real data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Settings must be in place before the app's modules read them.
process.env.DEMO_MODE = 'true'; // also mounts the demo routes, so they're tested too
process.env.DEMO_MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://localhost:27017/leadflow_test';
process.env.OPENAI_API_KEY = 'test-key'; // AI "on" so score jobs exist; nothing calls OpenAI (no dispatcher)
process.env.SMTP_HOST = '';
process.env.IMAP_HOST = '';
process.env.LEAD_RATE_LIMIT_MAX = '1000';

const { env } = await import('../src/config/env.js');
const dbName = new URL(env.mongodbUri).pathname.slice(1);
if (!dbName.includes('test')) throw new Error(`Refusing to run tests on "${dbName}": the database name must contain "test"`);

const mongoose = (await import('mongoose')).default;
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { createApp } = await import('../src/app.js');
const { createCompany } = await import('../src/services/company.service.js');
const { createUser } = await import('../src/services/auth.service.js');
const { handleIncomingEmail } = await import('../src/services/inbox.service.js');
const { Lead } = await import('../src/models/Lead.js');
const { AutomationEvent } = await import('../src/models/AutomationEvent.js');

let server;
let base;
const A = {};
const B = {};
const PASSWORD = 'correct-horse-battery';

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;

  for (const [c, name, email] of [
    [A, 'Alpha Homes', 'owner@alpha.test'],
    [B, 'Beta Motors', 'owner@beta.test'],
  ]) {
    const { company, apiKey } = await createCompany({ name });
    Object.assign(c, { company, apiKey, name });
    await createUser({ companyId: company._id, email, name: `${name} Owner`, role: 'owner', password: PASSWORD });
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    assert.equal(res.status, 200, `login ${email}`);
    c.cookie = res.headers.get('set-cookie').split(';')[0];
  }

  // Same customer contacts both companies; each company also gets one lead of its own.
  A.leadId = await submitForm(A, { name: 'Sara Shared', email: 'sara@example.com', source: 'WEBSITE' });
  B.leadId = await submitForm(B, { name: 'Sara Shared', email: 'sara@example.com', source: 'FACEBOOK' });
  A.otherLeadId = await submitForm(A, { name: 'Only Alpha', phone: '+971501111111', source: 'REFERRAL' });
  B.otherLeadId = await submitForm(B, { name: 'Only Beta', phone: '+971502222222', source: 'INSTAGRAM' });
});

after(async () => {
  server?.close();
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
});

async function submitForm(c, lead) {
  const res = await fetch(`${base}/api/forms/${c.company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lead),
  });
  assert.equal(res.status, 201, `form submit for ${c.name}: ${await res.clone().text()}`);
  return (await res.json()).data.id;
}

// Calls the API as company `c`: logged in (cookie) by default, or with its API key.
async function call(c, method, path, body, { apiKey = false } = {}) {
  const headers = apiKey ? { 'X-API-Key': c.apiKey } : { Cookie: c.cookie };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}/api${path}`, { method, headers, body: body && JSON.stringify(body) });
  const json = res.status === 204 ? null : await res.json();
  return { status: res.status, body: json };
}

test('website forms: each form key puts the lead in its own company', async () => {
  assert.equal(String((await Lead.findById(A.leadId)).companyId), String(A.company._id));
  assert.equal(String((await Lead.findById(B.leadId)).companyId), String(B.company._id));

  const unknown = await fetch(`${base}/api/forms/fk_doesnotexist123/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Nobody', email: 'x@example.com', source: 'WEBSITE' }),
  });
  assert.equal(unknown.status, 404);
});

test('duplicates are checked per company', async () => {
  // sara@example.com already exists in both companies (created in before()); that was allowed.
  // A second one in the same company within the window is a duplicate.
  const res = await fetch(`${base}/api/forms/${A.company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Sara Again', email: 'sara@example.com', source: 'WEBSITE' }),
  });
  assert.equal(res.status, 409);
});

test('the old public POST /api/leads now needs a login', async () => {
  const res = await fetch(`${base}/api/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Anon', email: 'anon@example.com', source: 'WEBSITE' }),
  });
  assert.equal(res.status, 401);
});

test('a logged-in user only lists their own company\'s leads', async () => {
  for (const [me, other] of [[A, B], [B, A]]) {
    const { status, body } = await call(me, 'GET', '/leads?limit=100');
    assert.equal(status, 200);
    const ids = body.data.map((l) => l._id);
    assert.deepEqual(ids.sort(), [me.leadId, me.otherLeadId].sort());
    assert.ok(!ids.includes(other.leadId));
    assert.equal(body.pagination.total, 2);

    // Searching for the shared customer finds only our copy.
    const search = await call(me, 'GET', '/leads?search=sara');
    assert.deepEqual(search.body.data.map((l) => l._id), [me.leadId]);
  }
});

test('the API key only gives access to its own company', async () => {
  const { status, body } = await call(A, 'GET', '/leads', null, { apiKey: true });
  assert.equal(status, 200);
  assert.deepEqual(body.data.map((l) => l._id).sort(), [A.leadId, A.otherLeadId].sort());

  const created = await call(A, 'POST', '/leads', { name: 'Via API', email: 'api@example.com', source: 'MANUAL' }, { apiKey: true });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.companyId, String(A.company._id));
  await Lead.deleteOne({ _id: created.body.data._id });
  await AutomationEvent.deleteMany({ 'data.leadId': created.body.data._id });

  const wrong = await fetch(`${base}/api/leads`, { headers: { 'X-API-Key': 'lf_not-a-real-key' } });
  assert.equal(wrong.status, 401);
});

test('another company\'s lead is "not found" for every action, and stays unchanged', async () => {
  const before = await Lead.findById(B.leadId).lean();
  const id = B.leadId;

  const attempts = [
    ['GET', `/leads/${id}`],
    ['PATCH', `/leads/${id}`, { assignedTo: 'intruder', followUpsStopped: true }],
    ['PATCH', `/leads/${id}/status`, { status: 'LOST' }],
    ['POST', `/leads/${id}/contact`, { channel: 'CALL', note: 'hi' }],
    ['POST', `/leads/${id}/notes`, { text: 'should not appear' }],
    ['POST', `/leads/${id}/score`],
    ['POST', `/demo/leads/${id}/simulate-reply`],
  ];
  for (const [method, path, body] of attempts) {
    for (const apiKey of [false, true]) {
      const res = await call(A, method, path, body, { apiKey });
      assert.equal(res.status, 404, `${method} ${path} (${apiKey ? 'API key' : 'cookie'}) should be 404, got ${res.status}`);
    }
  }

  const afterAttempts = await Lead.findById(B.leadId).lean();
  assert.deepEqual(afterAttempts, before, "B's lead must not change");
  assert.equal(await AutomationEvent.countDocuments({ 'data.leadId': id, eventType: 'lead.score' }), 1, 'no extra score job');
});

test('the owner can still work their own lead', async () => {
  const contacted = await call(A, 'POST', `/leads/${A.leadId}/contact`, { channel: 'CALL' });
  assert.equal(contacted.status, 200);
  assert.equal(contacted.body.data.status, 'CONTACTED');
  const note = await call(A, 'POST', `/leads/${A.leadId}/notes`, { text: 'Wants a viewing' });
  assert.equal(note.status, 201);
  const score = await call(A, 'POST', `/leads/${A.leadId}/score`);
  assert.equal(score.status, 202);
  assert.equal(score.body.data.companyId, String(A.company._id));
});

test('jobs belong to the lead\'s company, and each company only sees its own', async () => {
  for (const c of [A, B]) {
    const events = await AutomationEvent.find({ 'data.leadId': { $in: [c.leadId, c.otherLeadId] } }).lean();
    assert.ok(events.length > 0);
    for (const e of events) assert.equal(String(e.companyId), String(c.company._id));
  }

  const listA = await call(A, 'GET', '/automation-events?limit=100');
  assert.equal(listA.status, 200);
  assert.ok(listA.body.data.every((e) => e.companyId === String(A.company._id)));
  const leadsSeen = new Set(listA.body.data.map((e) => e.data.leadId));
  assert.ok(!leadsSeen.has(B.leadId) && !leadsSeen.has(B.otherLeadId));

  // Asking for B's lead's jobs by id returns nothing.
  const byLead = await call(A, 'GET', `/automation-events?leadId=${B.leadId}`);
  assert.equal(byLead.body.data.length, 0);

  // Retrying B's failed job from A: not found. From B: works.
  const failed = await AutomationEvent.findOneAndUpdate(
    { companyId: B.company._id, eventType: 'lead.notify_sales' },
    { $set: { status: 'FAILED' } },
    { returnDocument: 'after' },
  ).lean();
  assert.equal((await call(A, 'POST', `/automation-events/${failed.eventId}/retry`)).status, 404);
  assert.equal((await call(B, 'POST', `/automation-events/${failed.eventId}/retry`)).status, 200);
});

test('dashboard lists and stats only count the company\'s own leads', async () => {
  for (const c of [A, B]) {
    const stats = await call(c, 'GET', '/dashboard/stats?days=7');
    assert.equal(stats.status, 200);
    assert.equal(stats.body.data.totalLeads, 2);

    const attention = await call(c, 'GET', '/dashboard/attention');
    const all = [...attention.body.data.replied, ...attention.body.data.hot, ...attention.body.data.waiting];
    const ownIds = [c.leadId, c.otherLeadId];
    assert.ok(all.every((l) => ownIds.includes(l._id)), `${c.name} sees only its own leads`);
  }
});

test('/auth/me tells the dashboard which company the user is in', async () => {
  const me = await call(B, 'GET', '/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.data.companyName, 'Beta Motors');
  assert.equal(me.body.data.companyId, String(B.company._id));
});

test('a reply alert goes to the company of the lead that replied', async () => {
  // Pretend B sent a follow-up to its lead, and the customer replied to it.
  await Lead.updateOne(
    { _id: B.otherLeadId },
    { $push: { followUps: { number: 1, to: 'x', subject: 's', body: 'b', sentAt: new Date(), messageId: '<fu-b@test>' } } },
  );
  const matched = await handleIncomingEmail({ fromAddress: 'someone@example.com', subject: 'Re: s', inReplyTo: '<fu-b@test>' });
  assert.equal(String(matched), B.otherLeadId);

  const alert = await AutomationEvent.findOne({ eventType: 'lead.reply_alert', 'data.leadId': B.otherLeadId }).lean();
  assert.equal(String(alert.companyId), String(B.company._id));
});

// Last, so the extra leads don't change the counts checked above.
test('adding a lead by hand: own company, EMAIL source, follow-ups can start switched off', async () => {
  const res = await call(A, 'POST', '/leads', {
    name: 'Cold Email Reply',
    email: 'reply@example.com',
    source: 'EMAIL',
    requirements: 'Replied to our email, wants a viewing',
    followUpsStopped: true,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const lead = await Lead.findById(res.body.data._id);
  assert.equal(String(lead.companyId), String(A.company._id));
  assert.equal(lead.source, 'EMAIL');
  assert.equal(lead.followUpsStopped, true);

  // Without the flag, follow-ups stay on as before.
  const normal = await call(A, 'POST', '/leads', { name: 'Walk In', phone: '+971503333333', source: 'MANUAL' });
  assert.equal(normal.status, 201);
  assert.equal(normal.body.data.followUpsStopped, false);
});

test('website forms can\'t switch off follow-ups', async () => {
  const res = await fetch(`${base}/api/forms/${A.company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Sneaky', email: 'sneaky@example.com', source: 'WEBSITE', followUpsStopped: true }),
  });
  assert.equal(res.status, 400);
});
