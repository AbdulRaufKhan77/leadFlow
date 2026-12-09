import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { waitUntil } from '@vercel/functions';
import { env } from '../config/env.js';

// Outgoing email.
// - SMTP_HOST empty (default): nothing is sent, the email is printed to the console. Good for development.
// - SMTP_HOST set: sent over SMTP, e.g. Gmail (smtp.gmail.com, port 465, SMTP_SECURE=true, an App Password).

const transporter = env.smtpHost
  ? nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
  : null;

// Plain text only, so text from the lead or the AI can't inject HTML.
// Returns the Message-ID, which replies quote in their In-Reply-To header.
// `fromName`: show the email as from "<fromName> via LeadFlow" (the address stays MAIL_FROM's,
// which is the one the mail server allows us to send from). Used for follow-ups to leads.
export async function sendMail({ to, subject, text, headers, fromName }) {
  // Set our own Message-ID so we know it even in console mode.
  const domain = env.mailFrom.match(/@([^>\s]+)/)?.[1] ?? 'leadflow.local';
  const messageId = `<${randomUUID()}@${domain}>`;
  const replyTo = env.mailReplyTo || undefined;
  const from = fromName ? { name: `${fromName} via LeadFlow`, address: mailFromAddress() } : env.mailFrom;
  const fromText = typeof from === 'string' ? from : `"${from.name}" <${from.address}>`;

  if (!transporter) {
    const extra = Object.entries(headers ?? {}).map(([k, v]) => `\n  ${k}: ${v}`).join('');
    console.log(
      `[mail] (console only, SMTP_HOST not set)\n` +
        `  From:    ${fromText}\n  To:      ${to}\n  Subject: ${subject}` +
        (replyTo ? `\n  Reply-To: ${replyTo}` : '') +
        extra +
        '\n\n' +
        text.replace(/^/gm, '  '),
    );
    return messageId;
  }

  await transporter.sendMail({ from, to, replyTo, subject, text, headers, messageId });
  return messageId;
}

// "LeadFlow <hello@leadflow.local>" -> "hello@leadflow.local"
function mailFromAddress() {
  return env.mailFrom.match(/<([^>]+)>/)?.[1] ?? env.mailFrom.trim();
}

// Sends without making the request wait: the response goes out at once. Used where the time
// an email takes must not reveal anything (e.g. "forgot password" for an unknown email).
// On Vercel, waitUntil keeps the function alive until it's sent; elsewhere it does nothing.
export function sendMailInBackground(mail) {
  const sending = sendMail(mail).catch((err) => console.error(`[mail] background send failed: ${err.message}`));
  waitUntil(sending);
  return sending;
}
