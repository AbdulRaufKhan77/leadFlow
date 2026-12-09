// Sign-up page: a company signs up, confirms its email, waits for approval, then logs in.
//
//   npm test
//
// Uses its own database (leadflow_test_signup, wiped at the start). Emails are printed, and
// the tests read the links from there.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DEMO_MODE = 'false';
process.env.MONGODB_URI = process.env.TEST_SIGNUP_MONGODB_URI || 'mongodb://localhost:27017/leadflow_test_signup';
process.env.OPENAI_API_KEY = '';
process.env.SMTP_HOST = '';
process.env.IMAP_HOST = '';
process.env.CORS_ORIGINS = '';
process.env.TRUST_PROXY = 'true'; // each test request comes "from" its own IP (X-Forwarded-For)
process.env.ADMIN_EMAIL = 'admin@leadflow.test';
process.env.SIGNUP_AI_MONTHLY_LIMIT = '100';
process.env.SIGNUP_REQUIRES_APPROVAL = 'true';

const { env } = await import('../src/config/env.js');
const dbName = new URL(env.mongodbUri).pathname.slice(1);
if (!dbName.includes('test')) throw new Error(`Refusing to run tests on "${dbName}": the database name must contain "test"`);

const mongoose = (await import('mongoose')).default;
const { connectDatabase, disconnectDatabase } = await import('../src/config/database.js');
const { createApp } = await import('../src/app.js');
const { createCompany } = await import('../src/services/company.service.js');
const { createUser } = await import('../src/services/auth.service.js');
const { approveCompany } = await import('../src/services/signup.service.js');
const { Company } = await import('../src/models/Company.js');
const { User } = await import('../src/models/User.js');

const printed = [];
const originalLog = console.log;
console.log = (...args) => {
  const text = args.join(' ');
  if (text.startsWith('[mail]')) printed.push(text);
  else if (!text.startsWith('[signup]')) originalLog(...args);
};
const emailsTo = (address) => printed.filter((text) => text.includes(`To:      ${address}`));
const lastEmailTo = (address) => emailsTo(address).at(-1);
const tokenIn = (email) => email.match(/verify-email\?token=([\w-]+)/)?.[1];
const settle = () => new Promise((resolve) => setTimeout(resolve, 50)); // background emails

let server;
let base;
let ip = 0;
const PASSWORD = 'correct-horse-battery';

before(async () => {
  await connectDatabase();
  await mongoose.connection.dropDatabase();
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  console.log = originalLog;
  server?.close();
  await mongoose.connection.dropDatabase();
  await disconnectDatabase();
});

async function call(method, path, body, { cookie, sameIp } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'X-Forwarded-For': sameIp ?? `10.0.0.${++ip}`,
      ...(cookie && { Cookie: cookie }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], body: json, text };
}

const signUp = (fields) => call('POST', '/api/auth/signup', { companyName: 'Sunrise Clinic', name: 'Nadia Noor', password: PASSWORD, ...fields });
const login = (email, password = PASSWORD) => call('POST', '/api/auth/login', { email, password });

test('sign up, confirm the email, wait for approval, then log in', async () => {
  const res = await signUp({ email: 'Nadia@Sunrise.test' });
  assert.equal(res.status, 202);
  assert.match(res.body.data.message, /Check your email/);
  assert.equal(res.cookie, undefined); // not logged in

  const company = await Company.findOne({ name: 'Sunrise Clinic' }).lean();
  assert.equal(company.status, 'pending');
  assert.equal(company.aiMonthlyLimit, 100);
  assert.deepEqual(company.salesEmails, ['nadia@sunrise.test']);
  const owner = await User.findOne({ email: 'nadia@sunrise.test' }).lean();
  assert.equal(owner.role, 'owner');
  assert.equal(owner.emailVerified, false);

  // Before confirming: the right password says why; a wrong one says nothing more.
  assert.equal((await login('nadia@sunrise.test', 'wrong-password-123')).status, 401);
  const early = await login('nadia@sunrise.test');
  assert.equal(early.status, 403);
  assert.equal(early.body.error.code, 'EMAIL_NOT_VERIFIED');

  // The company's form doesn't work while it waits.
  assert.equal((await call('GET', `/f/${company.formKey}`)).status, 404);
  assert.equal((await call('POST', `/api/forms/${company.formKey}/leads`, { name: 'X', email: 'x@example.com', source: 'WEBSITE' })).status, 404);

  await settle();
  const token = tokenIn(lastEmailTo('nadia@sunrise.test'));
  assert.ok(token);
  assert.ok(lastEmailTo('nadia@sunrise.test').includes(`${env.publicBaseUrl}/verify-email?token=`));

  const verified = await call('POST', '/api/auth/verify-email', { token });
  assert.equal(verified.status, 200);
  assert.deepEqual(verified.body.data, { status: 'pending', companyName: 'Sunrise Clinic' });
  assert.equal(verified.cookie, undefined);
  await settle();
  assert.ok(lastEmailTo('admin@leadflow.test').includes(`npm run approve-company -- ${company._id}`));
  assert.equal((await call('POST', '/api/auth/verify-email', { token })).status, 400); // used up

  const waiting = await login('nadia@sunrise.test');
  assert.equal(waiting.status, 403);
  assert.equal(waiting.body.error.code, 'COMPANY_PENDING');

  await approveCompany(company._id);
  const ok = await login('nadia@sunrise.test');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.role, 'owner');
  assert.equal(ok.body.data.companyName, 'Sunrise Clinic');
  assert.equal((await call('GET', `/f/${company.formKey}`)).status, 200);

  // A company put back on hold is logged out.
  await Company.updateOne({ _id: company._id }, { $set: { status: 'pending' } });
  assert.equal((await call('GET', '/api/auth/me', null, { cookie: ok.cookie })).status, 401);
  await Company.updateOne({ _id: company._id }, { $set: { status: 'active' } });
});

test('signing up with an email that has a login: same answer, "log in instead" email, nothing created', async () => {
  const before = await Company.countDocuments();
  const res = await signUp({ email: 'nadia@sunrise.test', companyName: 'Other Name' });
  assert.equal(res.status, 202);
  assert.match(res.body.data.message, /Check your email/);
  assert.equal(await Company.countDocuments(), before);
  await settle();
  assert.match(lastEmailTo('nadia@sunrise.test'), /already has a login/);
  assert.ok((await login('nadia@sunrise.test')).status === 200); // password unchanged
});

test('users from before sign-up existed (no emailVerified field) still log in', async () => {
  const { company } = await createCompany({ name: 'Old Co' });
  await createUser({ companyId: company._id, email: 'old@oldco.test', name: 'Old', role: 'owner', password: PASSWORD });
  await User.collection.updateOne({ email: 'old@oldco.test' }, { $unset: { emailVerified: '' } });

  assert.equal((await login('old@oldco.test')).status, 200);
  await signUp({ email: 'old@oldco.test' });
  await settle();
  assert.match(lastEmailTo('old@oldco.test'), /already has a login/);
});

test('signing up again before confirming sends a new link; the old one stops working', async () => {
  await signUp({ email: 'omar@bright.test', companyName: 'Bright Dental' });
  await settle();
  const first = tokenIn(lastEmailTo('omar@bright.test'));
  await signUp({ email: 'omar@bright.test', companyName: 'Bright Dental' });
  await settle();
  const second = tokenIn(lastEmailTo('omar@bright.test'));
  assert.notEqual(first, second);
  assert.equal(await Company.countDocuments({ name: 'Bright Dental' }), 1);

  assert.equal((await call('POST', '/api/auth/verify-email', { token: first })).status, 400);
  assert.equal((await call('POST', '/api/auth/verify-email', { token: second })).status, 200);
});

test('confirmation links expire', async () => {
  await signUp({ email: 'late@slow.test', companyName: 'Slow Co' });
  await settle();
  const token = tokenIn(lastEmailTo('late@slow.test'));
  await User.collection.updateOne({ email: 'late@slow.test' }, { $set: { emailVerificationExpiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call('POST', '/api/auth/verify-email', { token })).status, 400);
});

test('without approval (SIGNUP_REQUIRES_APPROVAL=false) the link logs the owner straight in', async () => {
  env.signupRequiresApproval = false;
  try {
    await signUp({ email: 'fast@quick.test', companyName: 'Quick Cars' });
    await settle();
    const res = await call('POST', '/api/auth/verify-email', { token: tokenIn(lastEmailTo('fast@quick.test')) });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'active');
    assert.equal(res.body.data.user.role, 'owner');
    const me = await call('GET', '/api/auth/me', null, { cookie: res.cookie });
    assert.equal(me.body.data.companyName, 'Quick Cars');
  } finally {
    env.signupRequiresApproval = true;
  }
});

test('sign-up checks its fields and is rate limited', async () => {
  assert.equal((await signUp({ email: 'not-an-email' })).status, 400);
  assert.equal((await signUp({ email: 'a@b.test', password: 'short' })).status, 400);
  assert.equal((await signUp({ email: 'a@b.test', companyName: ' ' })).status, 400);
  assert.equal((await call('POST', '/api/auth/signup', { companyName: 'X', name: 'Y', email: 'a@b.test', password: PASSWORD, role: 'owner' })).status, 400);

  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await call('POST', '/api/auth/signup', { companyName: 'Spam', name: 'S', email: 'not-valid', password: PASSWORD }, { sameIp: '10.9.9.9' })).status);
  }
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429]);
});

test('a reset-password link also confirms the email', async () => {
  await signUp({ email: 'forgot@clinic.test', companyName: 'Forgetful Clinic' });
  await call('POST', '/api/auth/forgot-password', { email: 'forgot@clinic.test' });
  await settle();
  const token = lastEmailTo('forgot@clinic.test').match(/reset-password\?token=([\w-]+)/)[1];
  assert.equal((await call('POST', '/api/auth/reset-password', { token, password: 'a-new-password-1' })).status, 200);
  assert.equal((await User.findOne({ email: 'forgot@clinic.test' }).lean()).emailVerified, true);
  assert.equal((await login('forgot@clinic.test', 'a-new-password-1')).body.error.code, 'COMPANY_PENDING'); // still needs approval
});
