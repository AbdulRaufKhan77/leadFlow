// Creates a company and its owner's login by hand, active at once (no email confirmation or
// approval, unlike the sign-up page).
//
//   npm run create-company -- "<company name>" <owner email> "<owner name>"
//
// Prints the company's form key (for its website forms) and API key (shown only once).
// Asks for the owner's password without showing it. For scripts, set LEADFLOW_PASSWORD instead.
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { createCompany } from '../src/services/company.service.js';
import { createUser, MIN_PASSWORD_LENGTH } from '../src/services/auth.service.js';
import { Company } from '../src/models/Company.js';
import { User } from '../src/models/User.js';
import { askHidden } from './lib/ask-hidden.js';

const [companyName, email, name] = process.argv.slice(2);
if (!companyName || !email || !name) {
  console.error('Usage: npm run create-company -- "<company name>" <owner email> "<owner name>"');
  process.exit(1);
}

const password = process.env.LEADFLOW_PASSWORD || (await askHidden(`Owner password (min ${MIN_PASSWORD_LENGTH} characters): `));
if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  process.exit(1);
}

await connectDatabase();
try {
  if (await User.exists({ email: email.trim().toLowerCase() })) {
    throw new Error(`A user with email ${email} already exists`);
  }
  // New-lead alerts go to the owner until they change it in Settings.
  const { company, apiKey } = await createCompany({ name: companyName, salesEmails: [email.trim().toLowerCase()] });
  try {
    await createUser({ companyId: company._id, email, name, role: 'owner', password });
  } catch (err) {
    await Company.deleteOne({ _id: company._id }); // don't leave a company nobody can log into
    throw err;
  }
  console.log(`\nCreated "${company.name}" with owner ${name} <${email}>.\n`);
  console.log(`  Form key: ${company.formKey}`);
  console.log(`            website forms post to /api/forms/${company.formKey}/leads`);
  console.log(`  API key:  ${apiKey}`);
  console.log(`            for scripts/Postman (X-API-Key header). Shown only once: save it now.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
