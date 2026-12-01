import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

// Outgoing email. Locally this is Mailpit (http://localhost:8025 shows everything sent).
// For real email, set SMTP_HOST / SMTP_PORT / SMTP_SECURE / SMTP_USER / SMTP_PASS in backend/.env.

const transporter = nodemailer.createTransport({
  host: env.smtpHost,
  port: env.smtpPort,
  secure: env.smtpSecure,
  auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
});

// Plain text only, so text from the lead or the AI can't inject HTML.
export async function sendMail({ to, subject, text }) {
  const info = await transporter.sendMail({ from: env.mailFrom, to, subject, text });
  return info.messageId;
}
