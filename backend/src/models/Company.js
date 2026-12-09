import mongoose from 'mongoose';

// A business using LeadFlow. Every lead, job and user belongs to exactly one company,
// and every query filters by companyId, so companies never see each other's data.
export const COMPANY_STATUSES = ['active', 'pending'];

const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // active: works normally. pending: signed up on the website and waiting for the LeadFlow
    // admin to approve it (npm run approve-company): nobody can log in and its form is off.
    status: { type: String, enum: COMPANY_STATUSES, default: 'active' },
    // Public id for the company's website forms: POST /api/forms/<formKey>/leads.
    // Not a secret (it sits in the website's HTML). It only lets people submit leads.
    formKey: { type: String, required: true, unique: true },
    // --- Settings (dashboard Settings page; only the owner can change them) ---
    // What the business sells, in a sentence or two. Helps the AI score leads and write follow-ups.
    description: { type: String, trim: true, default: '', maxlength: 1000 },
    // Who gets the "new lead" and "<name> replied!" emails. Empty = nobody.
    salesEmails: { type: [String], default: [] },
    // Automatic follow-up emails to leads nobody has contacted yet (needs OPENAI_API_KEY).
    followUpsEnabled: { type: Boolean, default: true },
    // Minutes after the lead arrived, one per follow-up. Default: after 1 day and after 3 days.
    followUpDelaysMinutes: { type: [Number], default: () => [1440, 4320] },

    // Most AI calls (scores + follow-up emails) per calendar month. Empty = AI_MONTHLY_LIMIT
    // from the environment. Set by the LeadFlow admin, not on the Settings page.
    aiMonthlyLimit: { type: Number, min: 0 },

    // SHA-256 of the company's API key (X-API-Key header). The key itself is only shown once,
    // when it's created, so a database leak doesn't leak working keys.
    apiKeyHash: { type: String, unique: true, sparse: true },
  },
  { timestamps: true, versionKey: false },
);

export const Company = mongoose.model('Company', companySchema);
