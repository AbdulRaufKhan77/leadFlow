// Reads configuration from process.env once, at startup.
// Values are loaded from backend/.env by `node --env-file=.env` (see package.json scripts).

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  mongodbUri: required('MONGODB_URI'),
  // Leads with the same email or phone inside this window are rejected as duplicates. 0 = off.
  duplicateWindowHours: Number(process.env.DUPLICATE_WINDOW_HOURS ?? 24),

  // Outbox dispatcher. If N8N_WEBHOOK_URL is empty, events are stored but not sent.
  n8nWebhookUrl: process.env.N8N_WEBHOOK_URL || '',
  n8nWebhookSecret: process.env.N8N_WEBHOOK_SECRET || '',
  outboxPollIntervalMs: Number(process.env.OUTBOX_POLL_INTERVAL_MS) || 5000,
  outboxMaxAttempts: Number(process.env.OUTBOX_MAX_ATTEMPTS) || 8,

  // AI scoring + follow-up writing. Empty key = AI off (no score/follow-up jobs are created).
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-5.4-mini',
  openaiBaseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
  // Used in the AI prompts and in the follow-up email.
  businessName: process.env.BUSINESS_NAME || 'LeadFlow',
  businessDescription: process.env.BUSINESS_DESCRIPTION || '',

  // Auto follow-ups: minutes after lead creation, e.g. "1440,4320" = after 1 day and after 3 days.
  // Empty = no follow-ups.
  followUpDelaysMinutes: parseNumberList(process.env.FOLLOW_UP_DELAYS_MINUTES ?? '1440,4320'),

  // Outgoing mail (follow-ups). Defaults point at Mailpit from docker-compose.
  smtpHost: process.env.SMTP_HOST || 'localhost',
  smtpPort: Number(process.env.SMTP_PORT) || 1025,
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  mailFrom: process.env.MAIL_FROM || 'LeadFlow <hello@leadflow.local>',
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

if (env.n8nWebhookUrl && !env.n8nWebhookSecret) {
  throw new Error('N8N_WEBHOOK_SECRET is required when N8N_WEBHOOK_URL is set');
}

if (!Number.isFinite(env.duplicateWindowHours) || env.duplicateWindowHours < 0) {
  throw new Error('DUPLICATE_WINDOW_HOURS must be a number >= 0');
}
