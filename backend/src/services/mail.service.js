import nodemailer from 'nodemailer';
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
export async function sendMail({ to, subject, text }) {
  if (!transporter) {
    console.log(
      `[mail] (console only, SMTP_HOST not set)\n` +
        `  From:    ${env.mailFrom}\n  To:      ${to}\n  Subject: ${subject}\n\n` +
        text.replace(/^/gm, '  '),
    );
    return 'console';
  }

  const info = await transporter.sendMail({ from: env.mailFrom, to, subject, text });
  return info.messageId;
}
