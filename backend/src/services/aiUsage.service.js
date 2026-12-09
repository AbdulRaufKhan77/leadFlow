import { AiUsage } from '../models/AiUsage.js';
import { env } from '../config/env.js';

// Monthly AI limit per company, so one account can't run up the OpenAI bill.
// Every AI call (a score or a follow-up email) counts as one. 0 = no limit.

export function currentMonth(now = new Date()) {
  return now.toISOString().slice(0, 7); // "2026-12" (UTC)
}

export function monthlyLimit(company) {
  return company.aiMonthlyLimit ?? env.aiMonthlyLimit;
}

// Takes one call from this month's allowance. Returns false when it's used up.
// Safe with several workers at once: the filter only matches while count < limit, and when it
// doesn't match, the upsert tries to insert a second document for the same month, which the
// unique index rejects.
export async function reserveAiCall(company) {
  const limit = monthlyLimit(company);
  const filter = { companyId: company._id, month: currentMonth() };
  if (limit > 0) filter.count = { $lt: limit };
  try {
    await AiUsage.updateOne(filter, { $inc: { count: 1 } }, { upsert: true });
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
}

// Gives the call back, when the AI request failed (it will be retried).
export async function releaseAiCall(company) {
  await AiUsage.updateOne({ companyId: company._id, month: currentMonth(), count: { $gt: 0 } }, { $inc: { count: -1 } });
}

// { used, limit, month } for the Settings page. limit 0 = no limit.
export async function aiUsage(company) {
  const month = currentMonth();
  const doc = await AiUsage.findOne({ companyId: company._id, month }).lean();
  return { used: doc?.count ?? 0, limit: monthlyLimit(company), month };
}

export async function aiLimitReached(company) {
  const { used, limit } = await aiUsage(company);
  return limit > 0 && used >= limit;
}
