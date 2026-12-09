import { randomBytes, randomUUID } from 'node:crypto';
import { AutomationEvent } from '../models/AutomationEvent.js';
import { Lead } from '../models/Lead.js';
import { AppError } from '../middleware/error.middleware.js';
import { env } from '../config/env.js';
import { isAiEnabled, scoreLead, writeFollowUpEmail } from './ai.service.js';
import { sendMail } from './mail.service.js';
import { getCompany } from './company.service.js';
import { aiLimitReached, releaseAiCall, reserveAiCall } from './aiUsage.service.js';

const BATCH_SIZE = 10; // max events handled per poll
const LOCK_MS = 60_000; // how long a claimed event is reserved for one worker
const BASE_RETRY_DELAY_MS = 15_000; // 15s, 30s, 1m, 2m, 4m, ... capped at 1h
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Creating events
// ---------------------------------------------------------------------------

// Called once per new lead (lead.service.js). Always queues the "new lead" email to sales.
// With AI on, it also queues an AI score now and, if the company has follow-ups on, the
// follow-ups for later (nextAttemptAt = createdAt + the company's follow-up delays).
export async function createLeadEvents(lead, company) {
  const leadId = String(lead._id);
  const { companyId } = lead;
  const events = [{ eventId: randomUUID(), eventType: 'lead.notify_sales', companyId, data: { leadId, name: lead.name } }];

  if (isAiEnabled()) {
    events.push({ eventId: randomUUID(), eventType: 'lead.score', companyId, data: { leadId } });

    const delays = company.followUpsEnabled ? company.followUpDelaysMinutes : [];
    delays.forEach((minutes, index) => {
      events.push({
        eventId: randomUUID(),
        eventType: 'lead.follow_up',
        companyId,
        data: { leadId, followUpNumber: index + 1 },
        nextAttemptAt: new Date(lead.createdAt.getTime() + minutes * 60_000),
      });
    });
  }

  return AutomationEvent.insertMany(events);
}

// POST /api/leads/:id/score: score again, e.g. after the requirements were edited.
// If a score for this lead is already waiting, returns that one instead of queuing another,
// so clicking "Score again" five times costs one AI call, not five.
export async function queueLeadScore(companyId, leadId) {
  if (!isAiEnabled()) throw new AppError(409, 'AI_DISABLED', 'AI is off: set OPENAI_API_KEY in backend/.env');
  const exists = await Lead.exists({ _id: leadId, companyId });
  if (!exists) throw new AppError(404, 'NOT_FOUND', 'Lead not found');

  const company = await getCompany(companyId);
  if (await aiLimitReached(company)) {
    throw new AppError(429, 'AI_LIMIT_REACHED', 'This month\'s AI limit is used up. Scoring starts again next month');
  }

  const waiting = await AutomationEvent.findOne({
    companyId,
    eventType: 'lead.score',
    'data.leadId': String(leadId),
    status: 'PENDING',
  }).lean();
  if (waiting) return waiting;

  return AutomationEvent.create({ eventId: randomUUID(), eventType: 'lead.score', companyId, data: { leadId: String(leadId) } });
}

// Called by services/inbox.service.js when a lead replied: tell sales right away.
export async function queueReplyAlert(lead, reply) {
  return AutomationEvent.create({
    eventId: randomUUID(),
    eventType: 'lead.reply_alert',
    companyId: lead.companyId,
    data: { leadId: String(lead._id), name: lead.name, subject: reply.subject ?? '' },
  });
}

// ---------------------------------------------------------------------------
// Handlers: one per event type. Each returns a short result note on success
// and throws on failure (the dispatcher then retries with backoff).
// ---------------------------------------------------------------------------

const HANDLERS = {
  'lead.notify_sales': { isEnabled: () => true, run: notifySales },
  'lead.score': { isEnabled: isAiEnabled, run: handleLeadScore },
  'lead.follow_up': { isEnabled: isAiEnabled, run: handleFollowUp },
  'lead.reply_alert': { isEnabled: () => true, run: sendReplyAlert },
};

// The lead a job is about. Also checks the company, as a safety net: a job can only ever
// touch a lead of its own company.
function findEventLead(event) {
  return Lead.findOne({ _id: event.data.leadId, companyId: event.companyId }).lean();
}

// The job's company with its current settings (so a settings change applies to jobs already queued).
async function eventCompany(event) {
  const company = await getCompany(event.companyId);
  if (!company) throw new Error(`company ${event.companyId} not found`);
  return company;
}

// Event types this process can handle. Others (AI jobs without a key) stay PENDING.
function enabledEventTypes() {
  return Object.keys(HANDLERS).filter((type) => HANDLERS[type].isEnabled());
}

// Plain text on purpose: lead data can't inject HTML.
async function notifySales(event) {
  const lead = await findEventLead(event);
  if (!lead) return 'skipped: lead not found';
  const company = await eventCompany(event);
  if (!company.salesEmails.length) return 'skipped: no sales email set (Settings)';

  const text = [
    'A new lead just arrived in LeadFlow.',
    '',
    `Name:          ${lead.name}`,
    `Email:         ${lead.email ?? '-'}`,
    `Phone:         ${lead.phone ?? '-'}`,
    `Source:        ${lead.source}`,
    `Business type: ${lead.businessType ?? '-'}`,
    `Budget:        ${lead.budget != null ? lead.budget.toLocaleString('en-US') : '-'}`,
    `Priority:      ${lead.priority}`,
    '',
    'Requirements:',
    lead.requirements ?? '-',
    '',
    `Lead ID: ${lead._id}`,
    `Created: ${lead.createdAt.toISOString()}`,
  ].join('\n');

  await sendMail({ to: company.salesEmails, subject: `New lead: ${lead.name} (${lead.source})`, text });
  return `emailed ${company.salesEmails.join(', ')}`;
}

// Runs one AI call if the company has some of this month's allowance left; null if not.
// A failed call is given back, since the job will retry it.
async function withAiAllowance(company, call) {
  if (!(await reserveAiCall(company))) return null;
  try {
    return await call();
  } catch (err) {
    await releaseAiCall(company);
    throw err;
  }
}

const AI_LIMIT_SKIP = 'skipped: monthly AI limit reached';

async function handleLeadScore(event) {
  const lead = await findEventLead(event);
  if (!lead) return 'skipped: lead not found';

  const company = await eventCompany(event);
  const result = await withAiAllowance(company, () => scoreLead(lead, company));
  if (!result) return AI_LIMIT_SKIP;
  await Lead.updateOne({ _id: lead._id }, { $set: { aiScore: { ...result, scoredAt: new Date() } } });
  return `score ${result.score} (${result.label})`;
}

async function handleFollowUp(event) {
  const number = event.data.followUpNumber;

  const lead = await findEventLead(event);
  const company = await eventCompany(event);
  const skipReason = followUpSkipReason(lead, number, company);
  if (skipReason) return `skipped: ${skipReason}`;

  const email = await withAiAllowance(company, () => writeFollowUpEmail(lead, number, company));
  if (!email) return AI_LIMIT_SKIP;

  // The AI call takes a few seconds; check again in case a salesperson got there first.
  const latest = await Lead.findById(lead._id).lean();
  const lateSkipReason = followUpSkipReason(latest, number, company);
  if (lateSkipReason) return `skipped: ${lateSkipReason}`;

  // Every follow-up carries an unsubscribe link, plus the standard headers that let Gmail and
  // others show their own "Unsubscribe" button (one click, RFC 8058).
  const unsubscribeUrl = `${env.publicBaseUrl}/api/unsubscribe/${await ensureUnsubscribeToken(latest)}`;
  const text = `${email.body}\n\n--\nDon't want these emails? Unsubscribe: ${unsubscribeUrl}`;

  const messageId = await sendMail({
    fromName: company.name,
    to: latest.email,
    subject: email.subject,
    text,
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });

  // Known limit: if the app crashes between sending and this save, a retry sends the email again.
  await Lead.updateOne(
    { _id: lead._id, 'followUps.number': { $ne: number } },
    { $push: { followUps: { number, to: latest.email, ...email, messageId, sentAt: new Date() } } },
  );
  return `follow-up #${number} sent to ${latest.email}`;
}

// Random and unguessable: whoever has the link can unsubscribe that lead, nothing more.
async function ensureUnsubscribeToken(lead) {
  if (lead.unsubscribeToken) return lead.unsubscribeToken;
  const token = randomBytes(24).toString('base64url');
  await Lead.updateOne({ _id: lead._id, unsubscribeToken: { $exists: false } }, { $set: { unsubscribeToken: token } });
  // Read back in case another worker set one at the same moment.
  return (await Lead.findById(lead._id).select('unsubscribeToken').lean()).unsubscribeToken;
}

async function sendReplyAlert(event) {
  const lead = await findEventLead(event);
  if (!lead) return 'skipped: lead not found';
  const company = await eventCompany(event);
  if (!company.salesEmails.length) return 'skipped: no sales email set (Settings)';

  const text = [
    `${lead.name} replied to a follow-up email. Now is a great time to get back to them.`,
    '',
    `Their reply:   "${event.data.subject}" (in the inbox ${env.imapUser || 'that LeadFlow reads'})`,
    `Email:         ${lead.email ?? '-'}`,
    `Phone:         ${lead.phone ?? '-'}`,
    `AI score:      ${lead.aiScore?.label ? `${lead.aiScore.score} (${lead.aiScore.label})` : '-'}`,
    `Requirements:  ${lead.requirements ?? '-'}`,
    '',
    'Automatic follow-ups for this lead have stopped.',
    `Lead ID: ${lead._id}`,
  ].join('\n');

  await sendMail({ to: company.salesEmails, subject: `${lead.name} replied!`, text });
  return `emailed ${company.salesEmails.join(', ')}`;
}

// Follow-ups are only for leads nobody has dealt with yet.
function followUpSkipReason(lead, number, company) {
  if (!lead) return 'lead not found';
  if (!company.followUpsEnabled) return 'follow-ups are off for this company (Settings)';
  if (!lead.email) return 'lead has no email';
  if (lead.unsubscribedAt) return 'lead unsubscribed';
  if (lead.followUpsStopped) return 'follow-ups stopped by a user';
  if (lead.repliedAt) return 'lead replied';
  if (lead.lastContactedAt) return 'lead was already contacted';
  if (lead.status !== 'NEW') return `lead status is ${lead.status}`;
  if (lead.followUps?.some((f) => f.number === number)) return `follow-up #${number} already sent`;
  // Keep the order: if #1 is still retrying (e.g. mail server down), #2 must not go out first.
  // Throwing makes the dispatcher retry this one later.
  if (number > 1 && !lead.followUps?.some((f) => f.number === number - 1)) {
    throw new Error(`waiting for follow-up #${number - 1} to be sent first`);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Dispatcher: polls the outbox and runs the handler of each due event
// ---------------------------------------------------------------------------

let timer = null;
let stopped = true;
let stopping = false; // set during shutdown: finish the current job, don't start new ones
let currentRun = null;

export function startDispatcher() {
  if (!isAiEnabled()) console.warn('[outbox] OPENAI_API_KEY not set: AI scoring and follow-ups are off');

  const types = enabledEventTypes();
  stopped = false;
  stopping = false;
  console.log(`[outbox] dispatcher started (every ${env.outboxPollIntervalMs}ms) for: ${types.join(', ')}`);
  scheduleNextRun(0);
}

// Waits for the event in progress to finish, so shutdown never cuts one in half.
export async function stopDispatcher() {
  if (stopped) return;
  stopped = true;
  stopping = true;
  clearTimeout(timer);
  await currentRun;
  console.log('[outbox] dispatcher stopped');
}

// setTimeout chain (not setInterval) so runs never overlap.
function scheduleNextRun(delay) {
  timer = setTimeout(async () => {
    currentRun = dispatchDueEvents().catch((err) => console.error('[outbox] run failed:', err.message));
    await currentRun;
    currentRun = null;
    if (!stopped) scheduleNextRun(env.outboxPollIntervalMs);
  }, delay);
}

// Runs up to BATCH_SIZE due jobs and returns how many it ran. Also called directly by the
// tests (without the timer).
export async function dispatchDueEvents() {
  let handled = 0;
  while (handled < BATCH_SIZE && !stopping) {
    const event = await claimNextDueEvent();
    if (!event) break;
    await runHandler(event);
    handled++;
  }
  return handled;
}

// Serverless hosting (Vercel) has no timer running in the background. Instead, a scheduled
// request (routes/cron.routes.js) and every change (src/vercel.js) call this: it runs due jobs
// until none are left or the time budget is used up, and returns how many it ran.
export async function drainDueEvents(budgetMs) {
  const deadline = Date.now() + budgetMs;
  let total = 0;
  while (Date.now() < deadline && !stopping) {
    const handled = await dispatchDueEvents();
    total += handled;
    if (handled < BATCH_SIZE) break; // nothing more is due right now
  }
  return total;
}

// Atomically marks one due event as PROCESSING, so two API instances never handle the same
// event at the same time. attempts is counted here, so a crash mid-run still counts.
async function claimNextDueEvent() {
  const now = new Date();
  return AutomationEvent.findOneAndUpdate(
    {
      eventType: { $in: enabledEventTypes() },
      $or: [
        { status: 'PENDING', nextAttemptAt: { $lte: now } },
        { status: 'PROCESSING', lockedUntil: { $lte: now } },
      ],
    },
    {
      $set: { status: 'PROCESSING', lockedUntil: new Date(now.getTime() + LOCK_MS) },
      $inc: { attempts: 1 },
    },
    { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
  );
}

async function runHandler(event) {
  try {
    const handler = HANDLERS[event.eventType];
    const result = await handler.run(event);

    await AutomationEvent.updateOne(
      { _id: event._id },
      {
        $set: { status: 'DELIVERED', deliveredAt: new Date(), result },
        $unset: { lockedUntil: 1, lastError: 1 },
      },
    );
    console.log(`[outbox] ${event.eventType} ${event.eventId} (attempt ${event.attempts}): ${result}`);
  } catch (err) {
    await recordFailure(event, err);
  }
}

async function recordFailure(event, err) {
  // fetch() hides the real network error (e.g. ECONNREFUSED) in err.cause; nodemailer uses err.code.

  const code = err.cause?.code ?? err.code;
  const reason = code && !err.message.includes(code) ? `${err.message} (${code})` : err.message;

  if (event.attempts >= env.outboxMaxAttempts) {
    await AutomationEvent.updateOne(
      { _id: event._id },
      { $set: { status: 'FAILED', lastError: reason }, $unset: { lockedUntil: 1 } },
    );
    console.error(`[outbox] FAILED ${event.eventType} ${event.eventId} after ${event.attempts} attempts: ${reason}`);
    return;
  }

  const delay = Math.min(BASE_RETRY_DELAY_MS * 2 ** (event.attempts - 1), MAX_RETRY_DELAY_MS);
  const nextAttemptAt = new Date(Date.now() + delay);
  await AutomationEvent.updateOne(
    { _id: event._id },
    { $set: { status: 'PENDING', lastError: reason, nextAttemptAt }, $unset: { lockedUntil: 1 } },
  );
  console.warn(
    `[outbox] attempt ${event.attempts}/${env.outboxMaxAttempts} failed for ${event.eventType} ${event.eventId}: ${reason}. ` +
      `Retrying in ${Math.round(delay / 1000)}s`,
  );
}

// ---------------------------------------------------------------------------
// Inspecting and retrying events (used by routes/automation.routes.js)
// ---------------------------------------------------------------------------

export async function listEvents(companyId, { page, limit, status, leadId }) {
  const filter = { companyId };
  if (status) filter.status = status;
  if (leadId) filter['data.leadId'] = leadId;

  const [items, total] = await Promise.all([
    AutomationEvent.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AutomationEvent.countDocuments(filter),
  ]);

  return { data: items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

// Puts a FAILED event back in the queue with a fresh set of attempts.
export async function retryEvent(companyId, eventId) {
  const event = await AutomationEvent.findOneAndUpdate(
    { eventId, companyId, status: 'FAILED' },
    { $set: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (event) return event;

  const exists = await AutomationEvent.exists({ eventId, companyId });
  if (!exists) throw new AppError(404, 'NOT_FOUND', 'Event not found');
  throw new AppError(409, 'NOT_RETRYABLE', 'Only FAILED events can be retried');
}
