import { randomUUID } from 'node:crypto';
import { AutomationEvent } from '../models/AutomationEvent.js';
import { Lead } from '../models/Lead.js';
import { AppError } from '../middleware/error.middleware.js';
import { env } from '../config/env.js';
import { isAiEnabled, scoreLead, writeFollowUpEmail } from './ai.service.js';
import { sendMail } from './mail.service.js';

const BATCH_SIZE = 10; // max events handled per poll
const LOCK_MS = 60_000; // how long a claimed event is reserved for one worker
const REQUEST_TIMEOUT_MS = 10_000;
const BASE_RETRY_DELAY_MS = 15_000; // 15s, 30s, 1m, 2m, 4m, ... capped at 1h
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Creating events
// ---------------------------------------------------------------------------

// Called once per new lead (lead.service.js). Always queues the n8n notification.
// With AI on, it also queues an AI score now and the follow-ups for later
// (nextAttemptAt = createdAt + FOLLOW_UP_DELAYS_MINUTES).
export async function createLeadEvents(lead) {
  const leadId = String(lead._id);
  const events = [
    {
      eventId: randomUUID(),
      eventType: 'lead.created',
      data: {
        leadId,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        source: lead.source,
        businessType: lead.businessType,
        requirements: lead.requirements,
        budget: lead.budget,
        priority: lead.priority,
      },
    },
  ];

  if (isAiEnabled()) {
    events.push({ eventId: randomUUID(), eventType: 'lead.score', data: { leadId } });

    env.followUpDelaysMinutes.forEach((minutes, index) => {
      events.push({
        eventId: randomUUID(),
        eventType: 'lead.follow_up',
        data: { leadId, followUpNumber: index + 1 },
        nextAttemptAt: new Date(lead.createdAt.getTime() + minutes * 60_000),
      });
    });
  }

  return AutomationEvent.insertMany(events);
}

// POST /api/leads/:id/score: score again, e.g. after the requirements were edited.
export async function queueLeadScore(leadId) {
  if (!isAiEnabled()) throw new AppError(409, 'AI_DISABLED', 'AI is off: set OPENAI_API_KEY in backend/.env');
  const exists = await Lead.exists({ _id: leadId });
  if (!exists) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  return AutomationEvent.create({ eventId: randomUUID(), eventType: 'lead.score', data: { leadId: String(leadId) } });
}

// ---------------------------------------------------------------------------
// Handlers: one per event type. Each returns a short result note on success
// and throws on failure (the dispatcher then retries with backoff).
// ---------------------------------------------------------------------------

const HANDLERS = {
  'lead.created': { isEnabled: () => Boolean(env.n8nWebhookUrl), run: sendToN8n },
  'lead.score': { isEnabled: isAiEnabled, run: handleLeadScore },
  'lead.follow_up': { isEnabled: isAiEnabled, run: handleFollowUp },
};

// Event types this process can handle. Others stay PENDING until configured.
function enabledEventTypes() {
  return Object.keys(HANDLERS).filter((type) => HANDLERS[type].isEnabled());
}

// The JSON body n8n receives.
function toWebhookBody(event) {
  return {
    eventId: event.eventId,
    eventType: event.eventType,
    timestamp: event.createdAt.toISOString(),
    data: event.data,
  };
}

async function sendToN8n(event) {
  const response = await fetch(env.n8nWebhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-LeadFlow-Secret': env.n8nWebhookSecret,
    },
    body: JSON.stringify(toWebhookBody(event)),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    const text = (await response.text()).slice(0, 300);
    throw new Error(`n8n responded ${response.status}: ${text}`);
  }
  return `sent to n8n (${response.status})`;
}

async function handleLeadScore(event) {
  const lead = await Lead.findById(event.data.leadId).lean();
  if (!lead) return 'skipped: lead not found';

  const result = await scoreLead(lead);
  await Lead.updateOne({ _id: lead._id }, { $set: { aiScore: { ...result, scoredAt: new Date() } } });
  return `score ${result.score} (${result.label})`;
}

async function handleFollowUp(event) {
  const number = event.data.followUpNumber;

  const lead = await Lead.findById(event.data.leadId).lean();
  const skipReason = followUpSkipReason(lead, number);
  if (skipReason) return `skipped: ${skipReason}`;

  const email = await writeFollowUpEmail(lead, number);

  // The AI call takes a few seconds; check again in case a salesperson got there first.
  const latest = await Lead.findById(lead._id).lean();
  const lateSkipReason = followUpSkipReason(latest, number);
  if (lateSkipReason) return `skipped: ${lateSkipReason}`;

  await sendMail({ to: latest.email, subject: email.subject, text: email.body });

  // Known limit: if the app crashes between sending and this save, a retry sends the email again.
  await Lead.updateOne(
    { _id: lead._id, 'followUps.number': { $ne: number } },
    { $push: { followUps: { number, to: latest.email, ...email, sentAt: new Date() } } },
  );
  return `follow-up #${number} sent to ${latest.email}`;
}

// Follow-ups are only for leads nobody has dealt with yet.
function followUpSkipReason(lead, number) {
  if (!lead) return 'lead not found';
  if (!lead.email) return 'lead has no email';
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
let currentRun = null;

export function startDispatcher() {
  if (!env.n8nWebhookUrl) console.warn('[outbox] N8N_WEBHOOK_URL not set: lead.created events stay PENDING');
  if (!isAiEnabled()) console.warn('[outbox] OPENAI_API_KEY not set: AI scoring and follow-ups are off');

  const types = enabledEventTypes();
  if (types.length === 0) {
    console.warn('[outbox] nothing to handle: dispatcher disabled');
    return;
  }
  stopped = false;
  console.log(`[outbox] dispatcher started (every ${env.outboxPollIntervalMs}ms) for: ${types.join(', ')}`);
  scheduleNextRun(0);
}

// Waits for the event in progress to finish, so shutdown never cuts one in half.
export async function stopDispatcher() {
  if (stopped) return;
  stopped = true;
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

export async function dispatchDueEvents() {
  for (let i = 0; i < BATCH_SIZE && !stopped; i++) {
    const event = await claimNextDueEvent();
    if (!event) return;
    await runHandler(event);
  }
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

export async function listEvents({ page, limit, status, leadId }) {
  const filter = {};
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
export async function retryEvent(eventId) {
  const event = await AutomationEvent.findOneAndUpdate(
    { eventId, status: 'FAILED' },
    { $set: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (event) return event;

  const exists = await AutomationEvent.exists({ eventId });
  if (!exists) throw new AppError(404, 'NOT_FOUND', 'Event not found');
  throw new AppError(409, 'NOT_RETRYABLE', 'Only FAILED events can be retried');
}
