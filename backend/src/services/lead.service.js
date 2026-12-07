import { Lead } from '../models/Lead.js';
import { AppError } from '../middleware/error.middleware.js';
import { env } from '../config/env.js';
import { AutomationEvent } from '../models/AutomationEvent.js';
import { createLeadEvents } from './automation.service.js';
import { getCompany } from './company.service.js';

// Input to these functions has already been validated and normalized
// by validators/lead.validator.js.
//
// Every function takes the caller's companyId first and every query filters by it, so a
// company can only ever see or change its own leads. Another company's lead id gives 404,
// exactly like an id that doesn't exist (so nobody can probe for other companies' ids).

// Duplicate policy: a lead is a duplicate when another lead of the same company with the
// same email OR the same phone was created within the last DUPLICATE_WINDOW_HOURS.
// Older matches are treated as a new inquiry. A window of 0 turns the check off.
//
// Known limit: two identical requests arriving at the same moment can both pass
// the check. This guards against double submits and retries, not deliberate races.
export async function findRecentDuplicate(companyId, { email, phone }) {
  if (env.duplicateWindowHours <= 0) return null;

  const contactMatches = [];
  if (email) contactMatches.push({ email });
  if (phone) contactMatches.push({ phone });
  if (contactMatches.length === 0) return null;

  const since = new Date(Date.now() - env.duplicateWindowHours * 60 * 60 * 1000);

  return Lead.findOne({ companyId, $or: contactMatches, createdAt: { $gte: since } })
    .sort({ createdAt: -1 })
    .select('_id email phone createdAt')
    .lean();
}

export async function createLead(companyId, data) {
  const duplicate = await findRecentDuplicate(companyId, data);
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
  const company = await getCompany(companyId);
  if (!company) throw new AppError(404, 'NOT_FOUND', 'Company not found');

  const lead = await Lead.create({ ...data, companyId });
  try {
    await createLeadEvents(lead, company);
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

export async function listLeads(companyId, { page, limit, status, priority, source, aiLabel, search, sort }) {
  const filter = { companyId };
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

export async function getLeadById(companyId, id) {
  const lead = await Lead.findOne({ _id: id, companyId }).lean();
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  return lead;
}

// PATCH /api/leads/:id. `by` = name of the user making the change (for the activity log).
export async function updateLead(companyId, id, changes, by) {
  const update = { $set: { ...changes } };
  const activity = [];

  if (changes.followUpsStopped !== undefined) {
    activity.push({ type: changes.followUpsStopped ? 'FOLLOW_UPS_STOPPED' : 'FOLLOW_UPS_RESUMED', by, at: new Date() });
  }
  if (changes.lastContactedAt) {
    // firstContactedAt is only set once: see setFirstContactedAt below.
    await setFirstContactedAt(companyId, id, changes.lastContactedAt);
  }
  if (activity.length) update.$push = { activity: { $each: activity } };

  return saveLeadUpdate(companyId, id, update);
}

export async function updateLeadStatus(companyId, id, status, by) {
  const lead = await getLeadById(companyId, id);
  if (lead.status === status) return lead;
  return saveLeadUpdate(companyId, id, {
    $set: { status },
    $push: { activity: { type: 'STATUS_CHANGED', text: `${lead.status} -> ${status}`, by, at: new Date() } },
  });
}

// "I just called / messaged / emailed this lead." Stops automatic follow-ups (they skip
// leads with lastContactedAt) and moves a NEW lead to CONTACTED.
export async function contactLead(companyId, id, { channel, note }, by) {
  const lead = await getLeadById(companyId, id);
  const now = new Date();
  const activity = [{ type: 'CONTACTED', channel, text: note, by, at: now }];
  const set = { lastContactedAt: now };
  if (lead.status === 'NEW') {
    set.status = 'CONTACTED';
    activity.push({ type: 'STATUS_CHANGED', text: 'NEW -> CONTACTED', by, at: now });
  }
  await setFirstContactedAt(companyId, id, now);
  return saveLeadUpdate(companyId, id, { $set: set, $push: { activity: { $each: activity } } });
}

export async function addNote(companyId, id, text, by) {
  return saveLeadUpdate(companyId, id, { $push: { activity: { type: 'NOTE', text, by, at: new Date() } } });
}

async function setFirstContactedAt(companyId, id, at) {
  await Lead.updateOne({ _id: id, companyId, firstContactedAt: { $exists: false } }, { $set: { firstContactedAt: at } });
}

async function saveLeadUpdate(companyId, id, update) {
  const lead = await Lead.findOneAndUpdate({ _id: id, companyId }, update, {
    returnDocument: 'after',
    runValidators: true,
  }).lean();
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  return lead;
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
