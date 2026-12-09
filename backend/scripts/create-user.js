// Adds a dashboard user to an existing company. Usually the owner invites people from
// Settings -> Team instead; this is for setting up by hand.
//
//   npm run create-user -- <email> "<name>" [owner|member] [company id]
//
// The company id is only needed when there is more than one company.
// To start a new company with its owner, use `npm run create-company` instead.
// Asks for the password without showing it. For scripts, set LEADFLOW_PASSWORD instead.
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { createUser, MIN_PASSWORD_LENGTH } from '../src/services/auth.service.js';
import { USER_ROLES } from '../src/models/User.js';
import { Company } from '../src/models/Company.js';
import { askHidden } from './lib/ask-hidden.js';

const [email, name, role = 'member', companyArg] = process.argv.slice(2);
if (!email || !name || !USER_ROLES.includes(role)) {
  console.error('Usage: npm run create-user -- <email> "<name>" [owner|member] [company id]');
  process.exit(1);
}

await connectDatabase();
try {
  const company = await pickCompany(companyArg);

  const password = process.env.LEADFLOW_PASSWORD || (await askHidden(`Password (min ${MIN_PASSWORD_LENGTH} characters): `));
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);

  const user = await createUser({ companyId: company._id, email, name, role, password });
  console.log(`Created ${user.role} ${user.name} <${user.email}> in "${company.name}". Log in at the dashboard.`);
} catch (err) {
  console.error(err.code === 11000 ? `A user with email ${email} already exists` : err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

async function pickCompany(id) {
  if (id) {
    const company = /^[a-f\d]{24}$/i.test(id) && (await Company.findById(id).lean());
    if (!company) throw new Error(`No company with id ${id}`);
    return company;
  }
  const companies = await Company.find().select('name').lean();
  if (companies.length === 1) return companies[0];
  if (companies.length === 0) throw new Error('No company yet. Create one with: npm run create-company -- "<company name>" <owner email> "<owner name>"');
  throw new Error(
    'There is more than one company. Add its id at the end:\n' +
      companies.map((c) => `  ${c._id}  ${c.name}`).join('\n'),
  );
}
