import { Lead } from '../models/Lead.js';
import { AppError } from '../middleware/error.middleware.js';
import { env } from '../config/env.js';
import { AutomationEvent } from '../models/AutomationEvent.js';
import { createLeadEvents } from './automation.service.js';

// Input to these functions has already been validated and normalized
// by validators/lead.validator.js.

// Duplicate policy: a lead is a duplicate when another lead with the same email
// OR the same phone was created within the last DUPLICATE_WINDOW_HOURS.
// Older matches are treated as a new inquiry. A window of 0 turns the check off.
//
// Known limit: two identical requests arriving at the same moment can both pass
// the check. This guards against double submits and retries, not deliberate races.
export async function findRecentDuplicate({ email, phone }) {
  if (env.duplicateWindowHours <= 0) return null;

  const contactMatches = [];
  if (email) contactMatches.push({ email });
  if (phone) contactMatches.push({ phone });
  if (contactMatches.length === 0) return null;

  const since = new Date(Date.now() - env.duplicateWindowHours * 60 * 60 * 1000);

  return Lead.findOne({ $or: contactMatches, createdAt: { $gte: since } })
    .sort({ createdAt: -1 })
    .select('_id email phone createdAt')
    .lean();
}

export async function createLead(data) {
  const duplicate = await findRecentDuplicate(data);
  if (duplicate) {
    throw new AppError(409, 'DUPLICATE_LEAD', 'A lead with the same email or phone was created recently', {
      existingLeadId: duplicate._id,
      existingLeadCreatedAt: duplicate.createdAt,
      duplicateWindowHours: env.duplicateWindowHours,
    });
  }

  // Lead and outbox events are separate writes. MongoDB transactions would need a replica set,
  // so instead: if the events can't be saved, remove the lead (and any events already saved)
  // and fail the request. That way a saved lead always has its events, and the client can safely retry.
  const lead = await Lead.create(data);
  try {
    await createLeadEvents(lead);
  } catch (err) {
    await Promise.all([
      Lead.deleteOne({ _id: lead._id }),
      AutomationEvent.deleteMany({ 'data.leadId': String(lead._id) }),
    ]).catch((cleanupErr) =>
      console.error(`[lead] could not clean up lead ${lead._id} after event failure:`, cleanupErr.message),
    );
    throw err;
  }
  return lead;
}

export async function listLeads({ page, limit, status, priority, source, aiLabel, search, sort }) {
  const filter = {};
  if (status) filter.status = status;
  if (aiLabel) filter['aiScore.label'] = aiLabel;
  if (priority) filter.priority = priority;
  if (source) filter.source = source;
  if (search) {
    // Case-insensitive "contains" on name, email or phone. Fine for MVP data sizes;
    // switch to a text/Atlas Search index if this gets slow.
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { email: pattern }, { phone: pattern }];
  }

  const [items, total] = await Promise.all([
    Lead.find(filter)
      .sort(sort === 'score' ? { 'aiScore.score': -1, createdAt: -1, _id: -1 } : { createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Lead.countDocuments(filter),
  ]);

  return {
    data: items,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getLeadById(id) {
  const lead = await Lead.findById(id).lean();
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  return lead;
}

export async function updateLead(id, changes) {
  const lead = await Lead.findByIdAndUpdate(id, changes, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  return lead;
}

export async function updateLeadStatus(id, status) {
  return updateLead(id, { status });
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
