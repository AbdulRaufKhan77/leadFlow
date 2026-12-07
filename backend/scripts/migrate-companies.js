// One-time upgrade to company accounts. Run it once after updating:
//
//   npm run migrate:companies
//
// Leads, jobs and users created before company accounts existed have no company. This puts
// them all in one company:
//   - no company yet  -> creates one named BUSINESS_NAME. If backend/.env still has the old
//                        API_KEY, it becomes this company's API key, so Postman keeps working.
//   - one company     -> uses it
//   - more than one   -> stops; nothing is changed
// Companies without settings yet get them from backend/.env (BUSINESS_DESCRIPTION, SALES_EMAIL,
// FOLLOW_UP_DELAYS_MINUTES). Then it updates the database indexes.
// Safe to run again: it only touches records without a company, and companies without settings.
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { Company } from '../src/models/Company.js';
import { Lead } from '../src/models/Lead.js';
import { AutomationEvent } from '../src/models/AutomationEvent.js';
import { User } from '../src/models/User.js';
import { createCompany } from '../src/services/company.service.js';

const NO_COMPANY = { companyId: { $exists: false } };

// A company's first settings, from backend/.env. Changed later on the dashboard's Settings page.
const startingSettings = {
  description: env.businessDescription,
  salesEmails: [env.salesEmail],
  followUpsEnabled: true,
  followUpDelaysMinutes: env.followUpDelaysMinutes,
};

await connectDatabase();
try {
  const [leads, events, users] = await Promise.all([
    Lead.countDocuments(NO_COMPANY),
    AutomationEvent.countDocuments(NO_COMPANY),
    User.countDocuments(NO_COMPANY),
  ]);

  if (leads + events + users === 0) {
    console.log('Nothing to migrate: every lead, job and user already belongs to a company.');
  } else {
    console.log(`Without a company: ${leads} leads, ${events} jobs, ${users} users.`);
    const company = await pickOrCreateCompany();

    const set = { $set: { companyId: company._id } };
    const [l, e, u] = await Promise.all([
      Lead.updateMany(NO_COMPANY, set),
      AutomationEvent.updateMany(NO_COMPANY, set),
      User.updateMany(NO_COMPANY, set),
    ]);
    console.log(`Moved ${l.modifiedCount} leads, ${e.modifiedCount} jobs and ${u.modifiedCount} users into "${company.name}".`);
  }

  // Settings came after companies: fill them in for companies created before that.
  const filled = await Company.updateMany({ salesEmails: { $exists: false } }, { $set: startingSettings });
  if (filled.modifiedCount) {
    console.log(
      `Settings for ${filled.modifiedCount} company(ies) from backend/.env: alerts to ${env.salesEmail}, ` +
        `follow-ups after ${env.followUpDelaysMinutes.join(' and ')} min. Change them on the dashboard's Settings page.`,
    );
  }

  // Replace the old indexes with the new per-company ones (drops indexes the models no longer define).
  for (const model of [Company, Lead, AutomationEvent, User]) {
    const dropped = await model.syncIndexes();
    if (dropped.length) console.log(`${model.modelName}: dropped old indexes ${dropped.join(', ')}`);
  }
  console.log('Indexes are up to date.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

async function pickOrCreateCompany() {
  const companies = await Company.find().lean();
  if (companies.length === 1) return companies[0];
  if (companies.length > 1) {
    throw new Error('There is more than one company, so it is unclear where these records belong. Nothing was changed.');
  }

  const oldKey = process.env.API_KEY;
  const usable = oldKey && oldKey.length >= 16 && oldKey !== 'change-me';
  const { company, apiKey } = await createCompany({
    name: env.businessName,
    ...startingSettings,
    ...(usable && { apiKey: oldKey }),
  });

  console.log(`\nCreated company "${company.name}".`);
  console.log(`  Form key: ${company.formKey}`);
  console.log(`            website forms now post to /api/forms/${company.formKey}/leads`);
  if (usable) {
    console.log('  API key:  your existing API_KEY from backend/.env (unchanged, Postman keeps working)');
  } else {
    console.log(`  API key:  ${apiKey}`);
    console.log('            for scripts/Postman (X-API-Key header). Shown only once: save it now.');
  }
  console.log('');
  return company;
}
