// Reads configuration from process.env once, at startup.
// Values are loaded from backend/.env by `node --env-file=.env` (see package.json scripts).

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

// Demo mode (npm run demo): a separate database, fast follow-ups, and the /demo customer page.
// Your real leads are never touched in demo mode.
const demoMode = process.env.DEMO_MODE === 'true';

export const env = {
  demoMode,
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  mongodbUri: demoMode
    ? process.env.DEMO_MONGODB_URI || 'mongodb://localhost:27017/leadflow_demo'
    : required('MONGODB_URI'),

  // Websites allowed to call the API from the browser, comma-separated, e.g.
  // "https://yoursite.com,https://www.yoursite.com". Empty = none.
  corsOrigins: (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean),
  // Public lead creation: max requests per IP per window.
  leadRateLimitMax: Number(process.env.LEAD_RATE_LIMIT_MAX) || 10,
  leadRateLimitWindowMinutes: Number(process.env.LEAD_RATE_LIMIT_WINDOW_MINUTES) || 15,
  // true when running behind a proxy/load balancer, so req.ip is the visitor's IP.
  trustProxy: process.env.TRUST_PROXY === 'true',
  // Leads with the same email or phone inside this window are rejected as duplicates. 0 = off.
  duplicateWindowHours: Number(process.env.DUPLICATE_WINDOW_HOURS ?? 24),

  // Outbox dispatcher: runs background jobs (emails, AI) with retries.
  outboxPollIntervalMs: Number(process.env.OUTBOX_POLL_INTERVAL_MS) || 5000,
  outboxMaxAttempts: Number(process.env.OUTBOX_MAX_ATTEMPTS) || 8,
  // Serverless hosting (Vercel): there's no background timer, so a scheduler calls
  // GET /api/cron/tick with "Authorization: Bearer <CRON_SECRET>" every minute.
  // Empty = that URL is off (normal servers run the jobs themselves).
  cronSecret: process.env.CRON_SECRET || '',

  // AI scoring + follow-up writing. Empty key = AI off (no score/follow-up jobs are created).
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  // Most AI calls (scores + follow-up emails) per company per month. 0 = no limit.
  // A company's own aiMonthlyLimit (set in the database) overrides it.
  aiMonthlyLimit: Number(process.env.AI_MONTHLY_LIMIT || 500),

  // Sign-up page (/signup). New companies start with a smaller AI limit until you raise it.
  signupAiMonthlyLimit: Number(process.env.SIGNUP_AI_MONTHLY_LIMIT || 100),
  // true (default): a new company waits until you approve it (npm run approve-company).
  signupRequiresApproval: process.env.SIGNUP_REQUIRES_APPROVAL !== 'false',
  // Gets an email for every new sign-up. Empty = only the server log says so.
  adminEmail: process.env.ADMIN_EMAIL || '',
  // Starting values for a company's settings, used by `npm run migrate:companies` (your first
  // company) and `npm run demo:reset` (the demo company). After that, each company changes its
  // own on the dashboard's Settings page; these are not read while the server runs.
  businessName: process.env.BUSINESS_NAME || 'LeadFlow',
  businessDescription: process.env.BUSINESS_DESCRIPTION || '',

  // Follow-ups: minutes after lead creation, e.g. "1440,4320" = after 1 day and after 3 days.
  // Demo mode: after 1 and 3 minutes, so the audience sees it happen.
  followUpDelaysMinutes: demoMode
    ? parseNumberList(process.env.DEMO_FOLLOW_UP_DELAYS_MINUTES ?? '1,3')
    : parseNumberList(process.env.FOLLOW_UP_DELAYS_MINUTES ?? '1440,4320'),

  // Outgoing mail. SMTP_HOST empty = emails are printed to the console instead of sent.
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: Number(process.env.SMTP_PORT) || 587,
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  mailFrom: process.env.MAIL_FROM || 'LeadFlow <hello@leadflow.local>',
  // Where leads' replies go. Should be the inbox that IMAP_* reads, so replies get detected.
  // Empty = replies go to the MAIL_FROM address.
  mailReplyTo: process.env.MAIL_REPLY_TO || '',
  // Address of this backend as seen from the internet. Used in the unsubscribe link in emails.
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'http://localhost:5000').replace(/\/$/, ''),

  // Reply detection: reads this mailbox and stops follow-ups when a lead replies.
  // IMAP_HOST empty = off. For Gmail: imap.gmail.com, port 993, same address and App Password as SMTP.
  imapHost: process.env.IMAP_HOST || '',
  imapPort: Number(process.env.IMAP_PORT) || 993,
  imapSecure: process.env.IMAP_SECURE !== 'false',
  imapUser: process.env.IMAP_USER || process.env.SMTP_USER || '',
  imapPass: process.env.IMAP_PASS || process.env.SMTP_PASS || '',
  imapPollIntervalMs: demoMode ? 15_000 : Number(process.env.IMAP_POLL_INTERVAL_MS) || 60_000,
  // Gets the "new lead" and "replied" emails (starting value, see businessName above).
  salesEmail: process.env.SALES_EMAIL || 'sales@leadflow.local',
};

function parseNumberList(text) {
  const values = text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map(Number);
  if (values.some((n) => !Number.isFinite(n) || n <= 0)) {
    throw new Error(`FOLLOW_UP_DELAYS_MINUTES must be a comma-separated list of numbers > 0, got "${text}"`);
  }
  return values;
}

if (!Number.isInteger(env.aiMonthlyLimit) || env.aiMonthlyLimit < 0) {
  throw new Error('AI_MONTHLY_LIMIT must be a whole number >= 0 (0 = no limit)');
}

if (!Number.isInteger(env.signupAiMonthlyLimit) || env.signupAiMonthlyLimit < 0) {
  throw new Error('SIGNUP_AI_MONTHLY_LIMIT must be a whole number >= 0 (0 = no limit)');
}

if (!Number.isFinite(env.duplicateWindowHours) || env.duplicateWindowHours < 0) {
  throw new Error('DUPLICATE_WINDOW_HOURS must be a number >= 0');
}
