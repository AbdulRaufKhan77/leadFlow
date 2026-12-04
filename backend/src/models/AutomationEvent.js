import mongoose from 'mongoose';

// Outbox / job queue: one document per piece of background work.
//   lead.notify_sales -> "new lead" email to SALES_EMAIL
//   lead.score        -> AI scores the lead
//   lead.follow_up    -> AI writes a follow-up email and the backend sends it (not before nextAttemptAt)
// The handlers live in services/automation.service.js.
//
// Lifecycle:
//   PENDING ──(dispatcher claims it)──> PROCESSING ──(handler succeeded)──> DELIVERED
//      ^                                   │
//      └────(failed, attempts left)────────┤
//                                          └──(failed, no attempts left)──> FAILED
//
// A PROCESSING event whose lock expired (e.g. the API crashed mid-send) is picked up again.
export const EVENT_STATUSES = ['PENDING', 'PROCESSING', 'DELIVERED', 'FAILED'];

const automationEventSchema = new mongoose.Schema(
  {
    // Unique id per job, used in logs and in the retry URL.
    eventId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    // Same company as the lead the job is about. The dispatcher runs jobs of all companies;
    // the API only shows a company its own.
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    data: { type: Object, required: true },

    status: { type: String, enum: EVENT_STATUSES, default: 'PENDING' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    lockedUntil: { type: Date },
    lastError: { type: String },
    deliveredAt: { type: Date },
    // Short note from the handler on success, e.g. "score 82 (HOT)" or "skipped: lead already contacted".
    result: { type: String },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// Dispatcher queries: due PENDING events, and PROCESSING events with an expired lock.
automationEventSchema.index({ status: 1, nextAttemptAt: 1 });
automationEventSchema.index({ status: 1, lockedUntil: 1 });
// A company's job list (GET /api/automation-events).
automationEventSchema.index({ companyId: 1, createdAt: -1 });
// Look up the events of a lead.
automationEventSchema.index({ 'data.leadId': 1 });

export const AutomationEvent = mongoose.model('AutomationEvent', automationEventSchema);
