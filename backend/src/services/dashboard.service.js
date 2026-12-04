import { Lead } from '../models/Lead.js';

// Data for the dashboard's home screen and stats, always for one company. Plain queries + plain JavaScript on
// purpose: easy to follow, and fast enough for a small business's lead volume.

const LIST_LIMIT = 50;
const OPEN = { status: { $nin: ['CONVERTED', 'LOST'] } };

// Fields the lists need (keeps responses small).
const CARD_FIELDS = 'name email phone source status priority requirements budget aiScore repliedAt createdAt lastContactedAt followUps.sentAt';

// "Who should I talk to right now?", most urgent group first.
export async function getAttention(companyId) {
  const [replied, hot, waiting] = await Promise.all([
    // 1. Replied to a follow-up and nobody has got back to them since.
    Lead.find({
      companyId,
      ...OPEN,
      repliedAt: { $exists: true },
      $or: [{ lastContactedAt: { $exists: false } }, { $expr: { $lt: ['$lastContactedAt', '$repliedAt'] } }],
    })
      .sort({ repliedAt: -1 })
      .limit(LIST_LIMIT)
      .select(CARD_FIELDS)
      .lean(),

    // 2. HOT leads nobody has contacted yet.
    Lead.find({ companyId, status: 'NEW', lastContactedAt: { $exists: false }, repliedAt: { $exists: false }, 'aiScore.label': 'HOT' })
      .sort({ 'aiScore.score': -1, createdAt: 1 })
      .limit(LIST_LIMIT)
      .select(CARD_FIELDS)
      .lean(),

    // 3. Every other new lead still waiting for a first contact. Oldest waiting first.
    Lead.find({
      companyId,
      status: 'NEW',
      lastContactedAt: { $exists: false },
      repliedAt: { $exists: false },
      'aiScore.label': { $ne: 'HOT' },
    })
      .sort({ createdAt: 1 })
      .limit(LIST_LIMIT)
      .select(CARD_FIELDS)
      .lean(),
  ]);

  return { replied, hot, waiting };
}

// Numbers for the last `days` days (leads created in that window).
export async function getStats(companyId, days) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const leads = await Lead.find({ companyId, createdAt: { $gte: since } })
    .select('source status aiScore.label createdAt firstContactedAt repliedAt followUps.sentAt')
    .lean();

  const count = (key) => leads.reduce((acc, lead) => ({ ...acc, [key(lead)]: (acc[key(lead)] ?? 0) + 1 }), {});

  // Minutes from "lead arrived" to "a person first contacted them".
  const responseMinutes = leads
    .filter((lead) => lead.firstContactedAt)
    .map((lead) => (lead.firstContactedAt - lead.createdAt) / 60_000)
    .sort((a, b) => a - b);

  // Leads per day, oldest first, including days with zero leads.
  const perDay = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    perDay.push({ day, leads: leads.filter((lead) => lead.createdAt.toISOString().slice(0, 10) === day).length });
  }

  return {
    days,
    totalLeads: leads.length,
    bySource: count((lead) => lead.source),
    byLabel: count((lead) => lead.aiScore?.label ?? 'UNSCORED'),
    byStatus: count((lead) => lead.status),
    contacted: responseMinutes.length,
    medianResponseMinutes: median(responseMinutes),
    // Replied after getting an automatic follow-up: leads the follow-ups brought back.
    recoveredByFollowUps: leads.filter((lead) => lead.repliedAt && lead.followUps?.length).length,
    converted: leads.filter((lead) => lead.status === 'CONVERTED').length,
    perDay,
  };
}

function median(sorted) {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value);
}
