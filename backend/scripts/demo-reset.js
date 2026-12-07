// Resets the DEMO database: deletes all demo leads and jobs, then adds realistic sample
// leads so the dashboard never starts empty. Creates the demo company ("Demo Realty", from
// BUSINESS_NAME) and a demo login if they don't exist yet.
//
//   npm run demo:reset
//
// Safety: only runs in demo mode, and only on a database whose name contains "demo"
// (default leadflow_demo). Your real database is never touched.
import { randomBytes } from 'node:crypto';
import { env } from '../src/config/env.js';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { Lead } from '../src/models/Lead.js';
import { AutomationEvent } from '../src/models/AutomationEvent.js';
import { User } from '../src/models/User.js';
import { Company } from '../src/models/Company.js';
import { createUser } from '../src/services/auth.service.js';
import { createCompany } from '../src/services/company.service.js';

const dbName = new URL(env.mongodbUri).pathname.slice(1);
if (!env.demoMode || !dbName.includes('demo')) {
  console.error(`Refusing to reset "${dbName}": demo:reset only runs on a demo database (name containing "demo").`);
  process.exit(1);
}

const DEMO_EMAIL = 'demo@leadflow.local';
const HOUR = 60 * 60 * 1000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);

// name, source, type, requirements, budget, score, hoursAgo, what happened since
const SAMPLES = [
  ['Sara Khan', 'WEBSITE', 'Villa', 'Buy a villa within a month. 3 bedrooms in Arabian Ranches, close to schools.', 2500000, 88, 50, { replied: 2 }],
  ['Omar Haddad', 'FACEBOOK', 'Apartment', 'Rent an apartment in 1-3 months. 2 bedrooms in Dubai Marina.', 140000, 62, 30, { replied: 0.4 }],
  ['Arjun Mehta', 'GOOGLE_ADS', 'Townhouse', 'Buy a townhouse in 1-3 months. Near good schools.', 1900000, 81, 5],
  ['Fatima Noor', 'INSTAGRAM', 'Studio', 'Buy a studio in 3-6 months as an investment.', 450000, 48, 9],
  ['Maria Lopez', 'REFERRAL', 'Apartment', 'Buy an apartment in 3-6 months. 1 bedroom in JVC.', 700000, 55, 26],
  ['Chen Wei', 'WEBSITE', 'Villa', 'Buy a villa, just exploring, no timeline.', null, 18, 20],
  ['Hana Saeed', 'WEBSITE', 'Villa', 'Buy a villa within a month. 4 bedrooms in Dubai Hills.', 4200000, 84, 72, { contacted: 70, status: 'QUALIFIED' }],
  ['Tom Becker', 'GOOGLE_ADS', 'Apartment', 'Buy an apartment in 1-3 months. 2 bedrooms Downtown.', 1800000, 71, 120, { contacted: 118.5, status: 'CONVERTED' }],
  ['Aisha Rahman', 'FACEBOOK', 'Villa', 'Buy a villa in 1-3 months for a family of five.', 3000000, 77, 200, { contacted: 196, status: 'CONTACTED' }],
  ['Ravi Patel', 'INSTAGRAM', 'Apartment', 'Rent an apartment, just exploring, no timeline.', 90000, 41, 260, { contacted: 255, status: 'LOST' }],
  ['Noura Saleh', 'WHATSAPP', 'Townhouse', 'Rent a townhouse in 3-6 months.', null, 33, 300, { contacted: 290, status: 'CONTACTED' }],
];

function label(score) {
  return score >= 70 ? 'HOT' : score >= 40 ? 'WARM' : 'COLD';
}

function reason(score) {
  if (score >= 70) return 'Clear budget, a specific request and a near-term timeline.';
  if (score >= 40) return 'Realistic budget, but no firm timeline yet.';
  return 'No budget or timeline given; still researching.';
}

await connectDatabase();
try {
  const leads = await Lead.deleteMany({});
  const events = await AutomationEvent.deleteMany({});
  console.log(`Deleted ${leads.deletedCount} demo leads and ${events.deletedCount} jobs from "${dbName}".`);

  // One demo company, kept between resets (the /demo page uses its form key).
  // Its settings go back to demo values on every reset: fast follow-ups so the audience sees them.
  const demoSettings = {
    description: env.businessDescription,
    salesEmails: [env.salesEmail],
    followUpsEnabled: true,
    followUpDelaysMinutes: env.followUpDelaysMinutes,
  };
  let company = await Company.findOne().sort({ createdAt: 1 }).lean();
  if (company) {
    company = await Company.findByIdAndUpdate(company._id, { $set: demoSettings }, { returnDocument: 'after' }).lean();
  } else {
    company = (await createCompany({ name: env.businessName, ...demoSettings })).company;
    console.log(`Created demo company "${company.name}".`);
  }

  const docs = SAMPLES.map(([name, source, type, requirements, budget, score, hoursAgo, story = {}], i) => {
    const first = name.split(' ')[0];
    const email = `${name.toLowerCase().replace(' ', '.')}@example.com`;
    const lead = {
      companyId: company._id,
      name,
      email,
      phone: `+97150${String(1000000 + i * 104729).slice(0, 7)}`,
      source,
      businessType: type,
      requirements,
      status: story.status ?? 'NEW',
      createdAt: ago(hoursAgo),
      aiScore: { score, label: label(score), reason: reason(score), model: 'sample data', scoredAt: ago(hoursAgo) },
      followUps: [],
      activity: [],
    };
    if (budget) lead.budget = budget;

    if (story.replied !== undefined) {
      lead.followUps.push({
        number: 1,
        to: email,
        subject: `Following up on your enquiry, ${first}`,
        body: `Hi ${first},\n\nThanks for reaching out about ${requirements.charAt(0).toLowerCase()}${requirements.slice(1)} Would a quick call this week help you see a few options?\n\nThe ${company.name} team`,
        sentAt: ago(hoursAgo - 24),
        messageId: `<sample-${i}@leadflow.local>`,
      });
      lead.repliedAt = ago(story.replied);
    }
    if (story.contacted !== undefined) {
      lead.firstContactedAt = lead.lastContactedAt = ago(story.contacted);
      lead.activity.push({ type: 'CONTACTED', channel: 'CALL', by: 'Demo Advisor', at: ago(story.contacted) });
      lead.activity.push({ type: 'STATUS_CHANGED', text: `NEW -> ${story.status}`, by: 'Demo Advisor', at: ago(story.contacted) });
    }
    return lead;
  });

  // Bring the indexes up to date (older demo databases had indexes without companyId).
  await Promise.all([Lead.syncIndexes(), AutomationEvent.syncIndexes(), User.syncIndexes()]);

  // insertMany with timestamps off, so the backdated createdAt values are kept.
  await Lead.insertMany(docs, { timestamps: false });
  console.log(`Added ${docs.length} sample leads.`);

  // Older demo databases had no companies: attach every existing login to the demo company.
  const attached = await User.updateMany({ companyId: { $exists: false } }, { $set: { companyId: company._id } });
  if (attached.modifiedCount) console.log(`Attached ${attached.modifiedCount} existing login(s) to "${company.name}".`);

  if (!(await User.exists({ email: DEMO_EMAIL }))) {
    const password = process.env.DEMO_PASSWORD || randomBytes(9).toString('base64url');
    await createUser({ companyId: company._id, email: DEMO_EMAIL, name: 'Demo Advisor', role: 'owner', password });
    console.log(`\nDemo login created:\n  email:    ${DEMO_EMAIL}\n  password: ${password}\n(Shown once. Set DEMO_PASSWORD to choose it.)`);
  } else {
    console.log(`Demo login ${DEMO_EMAIL} already exists (password unchanged).`);
  }

  console.log(`\nStart the demo with: npm run demo`);
} finally {
  await disconnectDatabase();
}
