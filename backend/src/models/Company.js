import mongoose from 'mongoose';

// A business using LeadFlow. Every lead, job and user belongs to exactly one company,
// and every query filters by companyId, so companies never see each other's data.
const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // Public id for the company's website forms: POST /api/forms/<formKey>/leads.
    // Not a secret (it sits in the website's HTML). It only lets people submit leads.
    formKey: { type: String, required: true, unique: true },
    // SHA-256 of the company's API key (X-API-Key header). The key itself is only shown once,
    // when it's created, so a database leak doesn't leak working keys.
    apiKeyHash: { type: String, unique: true, sparse: true },
  },
  { timestamps: true, versionKey: false },
);

export const Company = mongoose.model('Company', companySchema);
