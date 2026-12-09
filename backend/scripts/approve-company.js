// Approves companies that signed up on the website (they can't log in until then).
//
//   npm run approve-company                              list the ones waiting
//   npm run approve-company -- <company id | owner email>  approve one; emails the owner
//   npm run approve-company -- --reject <id | email>     delete a sign-up you won't approve
//
// For the live site, run it against the live database and with the live address, so the
// email links point there:
//   MONGODB_URI="<Atlas URI>" PUBLIC_BASE_URL=https://<your-site> npm run approve-company -- <id>
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { sendMail } from '../src/services/mail.service.js';
import { approveCompany, findCompany, pendingCompanies, rejectCompany } from '../src/services/signup.service.js';

const args = process.argv.slice(2);
const reject = args[0] === '--reject';
const target = reject ? args[1] : args[0];
if (reject && !target) {
  console.error('Usage: npm run approve-company -- --reject <company id | owner email>');
  process.exit(1);
}

await connectDatabase();
try {
  if (!target) {
    const waiting = await pendingCompanies();
    if (!waiting.length) console.log('No companies are waiting for approval.');
    for (const { company, owner } of waiting) {
      const confirmed = owner?.emailVerified === false ? 'email NOT confirmed yet' : 'email confirmed';
      console.log(`${company._id}  ${company.name}  ·  ${owner?.name} <${owner?.email}>  ·  ${confirmed}  ·  ${company.createdAt.toISOString().slice(0, 16).replace('T', ' ')}`);
    }
  } else {
    const company = await findCompany(target);
    if (!company) throw new Error(`No company found for "${target}"`);

    if (reject) {
      await rejectCompany(company._id);
      console.log(`Deleted the sign-up "${company.name}" and its login.`);
    } else if (company.status !== 'pending') {
      console.log(`"${company.name}" is already active.`);
    } else {
      const owner = await approveCompany(company._id);
      console.log(`Approved "${company.name}".`);
      if (owner) {
        if (env.publicBaseUrl.includes('localhost')) console.warn(`Note: the email's link points at ${env.publicBaseUrl}. Set PUBLIC_BASE_URL for the live site.`);
        await sendMail({
          to: owner.email,
          subject: 'Your LeadFlow account is ready',
          text: [
            `Hi ${owner.name},`,
            '',
            `Good news: ${company.name} is approved and your LeadFlow account is ready.`,
            `Log in: ${env.publicBaseUrl}/login`,
            '',
            'To get started: describe your business in Settings (the AI uses it), share your lead form link,',
            'and invite your team from Settings -> Team.',
          ].join('\n'),
        });
        console.log(`Emailed ${owner.email}.${owner.emailVerified === false ? ' (They still need to confirm their email before logging in.)' : ''}`);
      }
    }
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
