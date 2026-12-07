import mongoose from 'mongoose';

export const LEAD_STATUSES = ['NEW', 'QUALIFIED', 'CONTACTED', 'FOLLOW_UP', 'CONVERTED', 'LOST'];
export const LEAD_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'];
export const LEAD_SOURCES = [
  'WEBSITE',
  'FACEBOOK',
  'INSTAGRAM',
  'GOOGLE_ADS',
  'WHATSAPP',
  'EMAIL', // e.g. a reply to a cold email, added by hand
  'REFERRAL',
  'MANUAL',
  'OTHER',
];

export const AI_LABELS = ['HOT', 'WARM', 'COLD'];
export const CONTACT_CHANNELS = ['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'OTHER'];
export const ACTIVITY_TYPES = ['CONTACTED', 'STATUS_CHANGED', 'NOTE', 'FOLLOW_UPS_STOPPED', 'FOLLOW_UPS_RESUMED'];

// International (E.164) format: "+" then 8-15 digits, e.g. +971501234567.
export const PHONE_REGEX = /^\+[1-9]\d{7,14}$/;

const leadSchema = new mongoose.Schema(
  {
    // The business this lead belongs to. Every lead query filters by it (see models/Company.js).
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    name: { type: String, required: true, trim: true },
    // Stored lowercased and trimmed so duplicate checks compare like with like.
    email: { type: String, trim: true, lowercase: true },
    phone: { type: String, trim: true, match: PHONE_REGEX },
    source: { type: String, required: true, enum: LEAD_SOURCES },
    businessType: { type: String, trim: true },
    requirements: { type: String, trim: true },
    budget: { type: Number, min: 0 },
    status: { type: String, enum: LEAD_STATUSES, default: 'NEW' },
    priority: { type: String, enum: LEAD_PRIORITIES, default: 'MEDIUM' },
    assignedTo: { type: String, trim: true },
    // Last time a *person* contacted the lead. Automatic follow-ups stop once this is set.
    lastContactedAt: { type: Date },
    // First time a person contacted the lead. Used for the "response time" stat.
    firstContactedAt: { type: Date },
    // Switched on by a salesperson: no more automatic follow-ups for this lead.
    followUpsStopped: { type: Boolean, default: false },

    // What people did with this lead, newest last: contacts, status changes, notes.
    activity: [
      {
        _id: false,
        type: { type: String, enum: ACTIVITY_TYPES, required: true },
        channel: { type: String, enum: CONTACT_CHANNELS }, // CONTACTED only
        text: { type: String }, // note text, or "NEW -> CONTACTED"
        by: { type: String, required: true }, // user name
        at: { type: Date, required: true },
      },
    ],

    // Filled in by the lead.score job (services/ai.service.js). Empty until scored.
    aiScore: {
      score: { type: Number, min: 0, max: 100 }, // 0-100, higher = more likely to buy
      label: { type: String, enum: AI_LABELS },
      reason: { type: String },
      model: { type: String },
      scoredAt: { type: Date },
    },

    // Set when the lead answered one of our emails (services/inbox.service.js). Stops follow-ups.
    repliedAt: { type: Date },
    // Set when the lead clicked the unsubscribe link. Stops follow-ups for good.
    unsubscribedAt: { type: Date },
    // Secret part of the unsubscribe link. Created with the first follow-up.
    unsubscribeToken: { type: String },

    // Automatic follow-up emails already sent to this lead (lead.follow_up jobs).
    followUps: [
      {
        _id: false,
        number: { type: Number, required: true }, // 1st, 2nd, ... follow-up
        to: { type: String, required: true },
        subject: { type: String, required: true },
        body: { type: String, required: true },
        sentAt: { type: Date, required: true },
        // Message-ID header of the email, to recognise replies to it (In-Reply-To / References).
        messageId: { type: String },
      },
    ],
  },
  {
    timestamps: true, // createdAt / updatedAt
    versionKey: false,
  },
);

// Every index used by the dashboard starts with companyId: each company only ever reads its own leads.

// Duplicate detection: "same email/phone created recently" (within one company).
leadSchema.index({ companyId: 1, email: 1, createdAt: -1 });
leadSchema.index({ companyId: 1, phone: 1, createdAt: -1 });

// Listing: filter by one field, newest first.
leadSchema.index({ companyId: 1, createdAt: -1 });
leadSchema.index({ companyId: 1, status: 1, createdAt: -1 });
leadSchema.index({ companyId: 1, priority: 1, createdAt: -1 });
leadSchema.index({ companyId: 1, source: 1, createdAt: -1 });
// Dashboard "needs attention" lists.
leadSchema.index({ companyId: 1, status: 1, lastContactedAt: 1, 'aiScore.score': -1 });
leadSchema.index({ companyId: 1, repliedAt: -1 });
// "Hottest leads first".
leadSchema.index({ companyId: 1, 'aiScore.score': -1, createdAt: -1 });

// Global on purpose: an unsubscribe link or a reply's Message-ID identifies one lead by itself.
leadSchema.index({ unsubscribeToken: 1 }, { unique: true, sparse: true });
leadSchema.index({ 'followUps.messageId': 1 });
// Reply detection fallback: match the sender's address.
leadSchema.index({ email: 1, createdAt: -1 });

export const Lead = mongoose.model('Lead', leadSchema);
