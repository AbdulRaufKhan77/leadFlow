// Creates a dashboard user (there's no public sign-up yet).
//
//   npm run create-user -- <email> "<name>" [owner|member]
//
// Asks for the password without showing it. For scripts, set LEADFLOW_PASSWORD instead.
import readline from 'node:readline';
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { createUser, MIN_PASSWORD_LENGTH } from '../src/services/auth.service.js';
import { USER_ROLES } from '../src/models/User.js';

const [email, name, role = 'owner'] = process.argv.slice(2);
if (!email || !name || !USER_ROLES.includes(role)) {
  console.error('Usage: npm run create-user -- <email> "<name>" [owner|member]');
  process.exit(1);
}

const password = process.env.LEADFLOW_PASSWORD || (await askHidden(`Password (min ${MIN_PASSWORD_LENGTH} characters): `));
if (password.length < MIN_PASSWORD_LENGTH) {
  console.error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  process.exit(1);
}

await connectDatabase();
try {
  const user = await createUser({ email, name, role, password });
  console.log(`Created ${user.role} ${user.name} <${user.email}>. Log in at the dashboard.`);
} catch (err) {
  console.error(err.code === 11000 ? `A user with email ${email} already exists` : err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

// Reads a line from the terminal without echoing what's typed.
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}
