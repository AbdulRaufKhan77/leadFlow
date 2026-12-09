// Phase 3c: forgot password, team invites, the monthly AI limit and "Score again" without
// duplicates.
//
//   npm test
//
// Uses its own database (leadflow_test_team, wiped at the start) and a fake OpenAI server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// Fake OpenAI: counts calls and answers in the shape the app asked for.
let aiCalls = 0;
const fakeOpenAi = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    aiCalls++;
    const request = JSON.parse(body);
    const answer =
      request.response_format.json_schema.name === 'lead_score'
        ? { score: 75, reason: 'Clear budget.' }
        : { subject: 'Your enquiry', body: 'Hi, shall we have a quick call?' };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }] }));
  });
});
await new Promise((resolve) => fakeOpenAi.listen(0, resolve));

process.env.DEMO_MODE = 'false';
process.env.MONGODB_URI = process.env.TEST_TEAM_MONGODB_URI || 'mongodb://localhost:27017/leadflow_test_team';
process.env.OPENAI_API_KEY = 'test-key';
process.env.OPENAI_BASE_URL = `http://localhost:${fakeOpenAi.address().port}`;
process.env.SMTP_HOST = ''; // emails are printed, not sent: the tests read the links from there
process.env.IMAP_HOST = '';
process.env.LEAD_RATE_LIMIT_MAX = '1000';
process.env.CORS_ORIGINS = '';
process.env.AI_MONTHLY_LIMIT = '500';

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
const { Company } = await import('../src/models/Company.js');
const { Invite } = await import('../src/models/Invite.js');

// Printed emails, so a test can pick the link out of one.
const printed = [];
const originalLog = console.log;
console.log = (...args) => {
  const text = args.join(' ');
  if (text.startsWith('[mail]')) printed.push(text);
  else originalLog(...args);
};
function lastEmailTo(address) {
  return printed.findLast((text) => text.includes(`To:      ${address}`));
}
function linkIn(email) {
  return email.match(/https?:\/\/\S+token=([\w-]+)/);
}

let server;
let base;
const PASSWORD = 'correct-horse-battery';
const A = {};
const B = {};

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;

  A.company = (await createCompany({ name: 'Alpha Homes', followUpsEnabled: false })).company;
  B.company = (await createCompany({ name: 'Beta Motors' })).company;
  await createUser({ companyId: A.company._id, email: 'owner@alpha.test', name: 'Olivia', role: 'owner', password: PASSWORD });
  await createUser({ companyId: A.company._id, email: 'member@alpha.test', name: 'Mo', role: 'member', password: PASSWORD });
  await createUser({ companyId: B.company._id, email: 'owner@beta.test', name: 'Bea', role: 'owner', password: PASSWORD });
  A.owner = await login('owner@alpha.test');
  A.member = await login('member@alpha.test');
  B.owner = await login('owner@beta.test');
});

after(async () => {
  console.log = originalLog;
  server?.close();
  fakeOpenAi.close();
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
});

async function login(email, password = PASSWORD) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  return res.status === 200 ? res.headers.get('set-cookie').split(';')[0] : null;
}

async function call(cookie, method, path, body) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  return {
    status: res.status,
    cookie: res.headers.get('set-cookie')?.split(';')[0],
    body: res.status === 204 ? null : await res.json(),
  };
}

async function submitForm(company, lead) {
  const res = await fetch(`${base}/api/forms/${company.formKey}/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'WEBSITE', ...lead }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).data.id;
}

async function runDueJobs() {
  await AutomationEvent.updateMany({ status: 'PENDING' }, { $set: { nextAttemptAt: new Date(0) } });
  while ((await dispatchDueEvents()) > 0);
}

// ---------------------------------------------------------------------------
// Forgot password
// ---------------------------------------------------------------------------

test('forgot password: same answer for any email, link resets once and logs out everywhere', async () => {
  const unknown = await call(null, 'POST', '/auth/forgot-password', { email: 'nobody@alpha.test' });
  const known = await call(null, 'POST', '/auth/forgot-password', { email: 'MEMBER@alpha.test' });
  assert.equal(unknown.status, 202);
  assert.deepEqual(known, unknown);
  assert.equal(lastEmailTo('nobody@alpha.test'), undefined);

  await new Promise((resolve) => setTimeout(resolve, 50)); // the email goes out after the response
  const [link, token] = linkIn(lastEmailTo('member@alpha.test'));
  assert.ok(link.startsWith(`${env.publicBaseUrl}/reset-password?token=`));

  assert.equal((await call(null, 'POST', '/auth/reset-password', { token, password: 'short' })).status, 400);
  assert.equal((await call(null, 'POST', '/auth/reset-password', { token: 'x'.repeat(43), password: 'a-new-password-1' })).status, 400);

  const reset = await call(null, 'POST', '/auth/reset-password', { token, password: 'a-new-password-1' });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.data.email, 'member@alpha.test');

  // Old browser session is gone, old password fails, new one works, link can't be used again.
  assert.equal((await call(A.member, 'GET', '/auth/me')).status, 401);
  assert.equal(await login('member@alpha.test'), null);
  A.member = await login('member@alpha.test', 'a-new-password-1');
  assert.ok(A.member);
  assert.equal((await call(null, 'POST', '/auth/reset-password', { token, password: 'another-password-2' })).status, 400);
});

test('forgot password: only the newest link works, and links expire', async () => {
  await call(null, 'POST', '/auth/forgot-password', { email: 'owner@beta.test' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const [, first] = linkIn(lastEmailTo('owner@beta.test'));
  await call(null, 'POST', '/auth/forgot-password', { email: 'owner@beta.test' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const [, second] = linkIn(lastEmailTo('owner@beta.test'));
  assert.notEqual(first, second);
  assert.equal((await call(null, 'POST', '/auth/reset-password', { token: first, password: 'beta-password-22' })).status, 400);

  const { User } = await import('../src/models/User.js');
  await User.updateOne({ email: 'owner@beta.test' }, { $set: { passwordResetExpiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call(null, 'POST', '/auth/reset-password', { token: second, password: 'beta-password-22' })).status, 400);
  assert.ok(await login('owner@beta.test')); // password unchanged
});

// ---------------------------------------------------------------------------
// Team invites
// ---------------------------------------------------------------------------

test('only the owner can invite; an invite link creates a member who is logged in', async () => {
  const byMember = await call(A.member, 'POST', '/team/invites', { email: 'sam@alpha.test', name: 'Sam' });
  assert.equal(byMember.status, 403);

  assert.equal((await call(A.owner, 'POST', '/team/invites', { email: 'MEMBER@alpha.test', name: 'Mo' })).status, 409);
  assert.equal((await call(A.owner, 'POST', '/team/invites', { email: 'not-an-email', name: 'X' })).status, 400);

  const invited = await call(A.owner, 'POST', '/team/invites', { email: 'Sam@Alpha.test', name: 'Sam' });
  assert.equal(invited.status, 201);
  assert.equal(invited.body.data.emailSent, true);
  assert.equal(invited.body.data.invite.email, 'sam@alpha.test');
  const [link, token] = linkIn(lastEmailTo('sam@alpha.test'));
  assert.equal(link, invited.body.data.inviteUrl);
  assert.ok(lastEmailTo('sam@alpha.test').includes('Olivia invited you to Alpha Homes'));

  // Owner sees the invite; a member sees the team but not the invites.
  const ownerView = await call(A.owner, 'GET', '/team');
  assert.deepEqual(ownerView.body.data.invites.map((i) => i.email), ['sam@alpha.test']);
  assert.ok(!JSON.stringify(ownerView.body).includes('tokenHash'));
  const memberView = await call(A.member, 'GET', '/team');
  assert.deepEqual(memberView.body.data.invites, []);
  assert.deepEqual(memberView.body.data.members.map((m) => m.email), ['owner@alpha.test', 'member@alpha.test']);

  const preview = await call(null, 'GET', `/auth/invite?token=${token}`);
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body.data, { email: 'sam@alpha.test', name: 'Sam', companyName: 'Alpha Homes', invitedBy: 'Olivia' });

  assert.equal((await call(null, 'POST', '/auth/accept-invite', { token, password: 'short' })).status, 400);
  const accepted = await call(null, 'POST', '/auth/accept-invite', { token, password: 'sams-password-1' });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.data.role, 'member');
  assert.equal(accepted.body.data.companyName, 'Alpha Homes');

  const me = await call(accepted.cookie, 'GET', '/auth/me');
  assert.equal(me.body.data.email, 'sam@alpha.test');
  assert.ok(await login('sam@alpha.test', 'sams-password-1'));

  // Used up.
  assert.equal((await call(null, 'GET', `/auth/invite?token=${token}`)).status, 400);
  assert.equal((await call(null, 'POST', '/auth/accept-invite', { token, password: 'sams-password-1' })).status, 400);
  assert.equal((await call(A.owner, 'GET', '/team')).body.data.invites.length, 0);
});

test('inviting again replaces the link; a cancelled or expired invite stops working', async () => {
  await call(A.owner, 'POST', '/team/invites', { email: 'kim@alpha.test', name: 'Kim' });
  const [, oldToken] = linkIn(lastEmailTo('kim@alpha.test'));
  const again = await call(A.owner, 'POST', '/team/invites', { email: 'kim@alpha.test', name: 'Kim' });
  const [, newToken] = linkIn(lastEmailTo('kim@alpha.test'));
  assert.equal((await call(null, 'GET', `/auth/invite?token=${oldToken}`)).status, 400);
  assert.equal((await call(null, 'GET', `/auth/invite?token=${newToken}`)).status, 200);

  // Another company can't cancel it.
  const inviteId = again.body.data.invite.id;
  assert.equal((await call(B.owner, 'DELETE', `/team/invites/${inviteId}`)).status, 404);
  assert.equal((await call(A.member, 'DELETE', `/team/invites/${inviteId}`)).status, 403);
  assert.equal((await call(A.owner, 'DELETE', `/team/invites/${inviteId}`)).status, 204);
  assert.equal((await call(null, 'POST', '/auth/accept-invite', { token: newToken, password: 'kims-password-1' })).status, 400);

  await call(A.owner, 'POST', '/team/invites', { email: 'lee@alpha.test', name: 'Lee' });
  const [, leeToken] = linkIn(lastEmailTo('lee@alpha.test'));
  await Invite.updateOne({ email: 'lee@alpha.test' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call(null, 'POST', '/auth/accept-invite', { token: leeToken, password: 'lees-password-1' })).status, 400);
});

test('the owner can remove a member (logged out at once), never the owner', async () => {
  const team = (await call(A.owner, 'GET', '/team')).body.data.members;
  const owner = team.find((m) => m.role === 'owner');
  const sam = team.find((m) => m.email === 'sam@alpha.test');
  const samCookie = await login('sam@alpha.test', 'sams-password-1');

  assert.equal((await call(A.member, 'DELETE', `/team/members/${sam.id}`)).status, 403);
  assert.equal((await call(B.owner, 'DELETE', `/team/members/${sam.id}`)).status, 404);
  assert.equal((await call(A.owner, 'DELETE', `/team/members/${owner.id}`)).status, 409);

  assert.equal((await call(A.owner, 'DELETE', `/team/members/${sam.id}`)).status, 204);
  assert.equal((await call(samCookie, 'GET', '/auth/me')).status, 401);
  assert.equal(await login('sam@alpha.test', 'sams-password-1'), null);
});

// ---------------------------------------------------------------------------
// "Score again" and the monthly AI limit
// ---------------------------------------------------------------------------

test('"Score again" while a score is waiting does not queue another', async () => {
  const leadId = await submitForm(A.company, { name: 'Dana', email: 'dana@example.com', requirements: '3-bed villa' });
  const first = await call(A.member, 'POST', `/leads/${leadId}/score`);
  const second = await call(A.member, 'POST', `/leads/${leadId}/score`);
  assert.equal(first.status, 202);
  assert.equal(second.body.data.eventId, first.body.data.eventId);
  // The one queued with the new lead is waiting too, so even "first" reused it.
  assert.equal(await AutomationEvent.countDocuments({ eventType: 'lead.score', 'data.leadId': leadId }), 1);

  await runDueJobs();
  const after = await call(A.member, 'POST', `/leads/${leadId}/score`);
  assert.notEqual(after.body.data.eventId, first.body.data.eventId); // done, so a new one is fine
});

test('monthly AI limit: calls stop when used up, Settings shows usage, score button says why', async () => {
  await runDueJobs();
  await Company.updateOne({ _id: B.company._id }, { $set: { aiMonthlyLimit: 2, followUpsEnabled: false } });

  const callsBefore = aiCalls;
  const ids = [];
  for (const name of ['Ann', 'Ben', 'Cal']) ids.push(await submitForm(B.company, { name, email: `${name}@example.com` }));
  await runDueJobs();
  assert.equal(aiCalls - callsBefore, 2);

  const results = await AutomationEvent.find({ companyId: B.company._id, eventType: 'lead.score' }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(results.map((e) => e.status), ['DELIVERED', 'DELIVERED', 'DELIVERED']);
  assert.equal(results[2].result, 'skipped: monthly AI limit reached');

  const settings = await call(B.owner, 'GET', '/settings');
  assert.equal(settings.body.aiUsage.used, 2);
  assert.equal(settings.body.aiUsage.limit, 2);

  const again = await call(B.owner, 'POST', `/leads/${ids[2]}/score`);
  assert.equal(again.status, 429);
  assert.equal(again.body.error.code, 'AI_LIMIT_REACHED');

  // Another company has its own allowance.
  const alpha = await call(A.owner, 'GET', '/settings');
  assert.equal(alpha.body.aiUsage.limit, 500);
  assert.ok(alpha.body.aiUsage.used >= 1);
});

test('a failed AI call does not use up the allowance', async () => {
  const { AiUsage } = await import('../src/models/AiUsage.js');
  const usage = () => AiUsage.findOne({ companyId: A.company._id }).lean().then((d) => d?.count ?? 0);
  const before = await usage();

  fakeOpenAi.closeAllConnections();
  const realUrl = env.openaiBaseUrl;
  env.openaiBaseUrl = 'http://localhost:1'; // nothing listens here
  try {
    const leadId = await submitForm(A.company, { name: 'Eve', email: 'eve@example.com' });
    await AutomationEvent.updateMany({ status: 'PENDING' }, { $set: { nextAttemptAt: new Date(0) } });
    await dispatchDueEvents();
    const job = await AutomationEvent.findOne({ eventType: 'lead.score', 'data.leadId': leadId }).lean();
    assert.equal(job.status, 'PENDING'); // will retry
    assert.ok(job.lastError);
  } finally {
    env.openaiBaseUrl = realUrl;
  }
  assert.equal(await usage(), before);
});
