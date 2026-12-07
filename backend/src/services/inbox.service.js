import { ImapFlow } from 'imapflow';
import { env } from '../config/env.js';
import { Lead } from '../models/Lead.js';
import { queueReplyAlert } from './automation.service.js';

// Reply detection. Every IMAP_POLL_INTERVAL_MS this reads new emails in the inbox that
// leads reply to (MAIL_REPLY_TO / MAIL_FROM) and, when one is from a lead we followed up:
//   1. sets lead.repliedAt  -> remaining follow-ups are skipped
//   2. queues lead.reply_alert -> sales gets a "<name> replied!" email
// It only reads: emails are not moved, deleted or marked as read.
//
// Off unless IMAP_HOST is set.

const FIRST_RUN_LOOKBACK_DAYS = 2; // after a restart, re-check the last 2 days (safe: see handleIncomingEmail)

let timer = null;
let stopped = true;
let currentRun = null;
let lastUid = 0; // highest message UID already checked (resets on restart)

export function startInboxWatcher() {
  if (!env.imapHost) {
    console.warn('[inbox] IMAP_HOST not set: reply detection is off');
    return;
  }
  stopped = false;
  console.log(`[inbox] watching ${env.imapUser}@${env.imapHost} every ${env.imapPollIntervalMs}ms`);
  scheduleNextRun(0);
}

export async function stopInboxWatcher() {
  if (stopped) return;
  stopped = true;
  clearTimeout(timer);
  await currentRun;
  console.log('[inbox] stopped');
}

function scheduleNextRun(delay) {
  timer = setTimeout(async () => {
    currentRun = checkInbox().catch((err) => console.error('[inbox] check failed:', err.message));
    await currentRun;
    currentRun = null;
    if (!stopped) scheduleNextRun(env.imapPollIntervalMs);
  }, delay);
}

// One check, for serverless hosting (routes/cron.routes.js). Returns false when reply detection is off.
export async function checkInboxOnce() {
  if (!env.imapHost) return false;
  await checkInbox();
  return true;
}

// One short connection per check: simple, and nothing to keep alive or reconnect.
async function checkInbox() {
  const client = new ImapFlow({
    host: env.imapHost,
    port: env.imapPort,
    secure: env.imapSecure,
    auth: { user: env.imapUser, pass: env.imapPass },
    logger: false,
  });
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const query = lastUid
        ? { uid: `${lastUid + 1}:*` }
        : { since: new Date(Date.now() - FIRST_RUN_LOOKBACK_DAYS * 24 * 60 * 60 * 1000) };
      // "n:*" always includes the newest message even if it's older than n, hence the filter.
      const uids = ((await client.search(query, { uid: true })) || []).filter((uid) => uid > lastUid);
      if (uids.length === 0) return;

      for await (const message of client.fetch(
        uids,
        { uid: true, envelope: true, headers: ['references', 'auto-submitted', 'x-autoreply', 'precedence'] },
        { uid: true },
      )) {
        const headers = message.headers?.toString() ?? '';
        await handleIncomingEmail({
          fromAddress: message.envelope?.from?.[0]?.address,
          subject: message.envelope?.subject,
          inReplyTo: message.envelope?.inReplyTo,
          references: headers.match(/^references:[\s\S]*?(?=\r?\n\S|$)/im)?.[0].match(/<[^>]+>/g) ?? [],
          isAutomatic: isAutomaticEmail(headers),
        });
        lastUid = Math.max(lastUid, message.uid);
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

// Out-of-office replies and mailing-list mail must not count as "the lead replied".
function isAutomaticEmail(headers) {
  return (
    /^auto-submitted:\s*(?!no\b)\S/im.test(headers) ||
    /^x-autoreply:/im.test(headers) ||
    /^precedence:\s*(auto_reply|bulk|junk|list)/im.test(headers)
  );
}

// Exported so it can be tested without a mail server.
// Safe to call twice for the same email: repliedAt and the alert are only set once per lead.
export async function handleIncomingEmail({ fromAddress, subject, inReplyTo, references = [], isAutomatic = false }) {
  if (isAutomatic) return null;
  if (fromAddress && /^(mailer-daemon|postmaster)@/i.test(fromAddress)) return null; // bounces

  // 1. Best match: the reply quotes the Message-ID of one of our follow-ups.
  const quotedIds = [inReplyTo, ...references].filter(Boolean);
  let lead = quotedIds.length ? await Lead.findOne({ 'followUps.messageId': { $in: quotedIds } }).lean() : null;

  // 2. Fallback (e.g. the lead wrote a new email instead of pressing Reply):
  //    same address as a lead we have sent follow-ups to.
  if (!lead && fromAddress) {
    lead = await Lead.findOne({ email: fromAddress.toLowerCase(), 'followUps.0': { $exists: true } })
      .sort({ createdAt: -1 })
      .lean();
  }
  if (!lead) return null;

  return (await markReplied(lead, subject)) ? lead._id : null;
}

// The lead replied: stop follow-ups and alert sales. Only once per lead.
// Also used by the demo's "simulate customer reply" button (routes/demo.routes.js).
export async function markReplied(lead, subject) {
  const result = await Lead.updateOne({ _id: lead._id, repliedAt: { $exists: false } }, { $set: { repliedAt: new Date() } });
  if (result.modifiedCount === 0) return false; // already handled

  await queueReplyAlert(lead, { subject });
  console.log(`[inbox] ${lead.email} replied ("${subject}"): follow-ups stopped, sales alerted`);
  return true;
}
