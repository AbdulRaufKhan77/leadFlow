import mongoose from 'mongoose';

// How many AI calls a company made in a calendar month (UTC), for the monthly AI limit
// (services/aiUsage.service.js). One document per company per month.
const aiUsageSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
    month: { type: String, required: true }, // "2026-12"
    count: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false },
);

// Also what makes the limit safe with several workers: see reserveAiCall().
aiUsageSchema.index({ companyId: 1, month: 1 }, { unique: true });

export const AiUsage = mongoose.model('AiUsage', aiUsageSchema);
