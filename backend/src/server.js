import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { startDispatcher, stopDispatcher } from './services/automation.service.js';
import { startInboxWatcher, stopInboxWatcher } from './services/inbox.service.js';
import { Lead } from './models/Lead.js';
import { User } from './models/User.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function start() {
  await connectDatabase();
  await warnIfNotMigrated();

  const app = createApp();
  // Express 5 passes listen errors (e.g. EADDRINUSE) to this callback instead of throwing.
  const server = app.listen(env.port, async (err) => {
    if (err) {
      console.error(`[server] cannot listen on port ${env.port}: ${err.code || err.message}`);
      if (err.code === 'EADDRINUSE') {
        console.error(
          `[server] Something else (probably another LeadFlow backend, e.g. "npm run dev") is already using port ${env.port}.\n` +
            `         Stop it (Ctrl+C in its terminal), or use another port: PORT=${env.port + 1} npm run ${env.demoMode ? 'demo' : 'dev'}`,
        );
      }
      await disconnectDatabase();
      process.exit(1);
    }
    console.log(`[server] listening on http://localhost:${env.port} (${env.nodeEnv})`);
    if (env.demoMode) {
      console.log(
        `[demo] DEMO MODE: database "${new URL(env.mongodbUri).pathname.slice(1)}" ` +
          `(demo:reset sets follow-ups to ${env.followUpDelaysMinutes.join(' and ')} min). ` +
          `Customer page: http://localhost:${env.port}/demo  Dashboard: http://localhost:${env.port}/`,
      );
    }
    startDispatcher();
    startInboxWatcher();
  });

  let shuttingDown = false;

  // Stop accepting new connections, let in-flight requests finish, then close the DB.
  async function shutdown(reason, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] shutting down (${reason})`);

    // Safety net: exit even if something hangs.
    setTimeout(() => {
      console.error('[server] shutdown timed out, forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();

    server.close(async () => {
      await Promise.all([stopDispatcher(), stopInboxWatcher()]);
      await disconnectDatabase();
      console.log('[server] stopped');
      process.exit(exitCode);
    });
    // Drop idle keep-alive connections so server.close() can finish.
    server.closeIdleConnections();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => {
    console.error('[server] unhandled rejection:', err);
    shutdown('unhandledRejection', 1);
  });
}

// Data from before company accounts has no companyId and is invisible until migrated.
async function warnIfNotMigrated() {
  const noCompany = { companyId: { $exists: false } };
  if ((await Lead.exists(noCompany)) || (await User.exists(noCompany))) {
    console.warn(
      '[server] Some leads or users don\'t belong to a company yet, so nobody can see them.\n' +
        `         Run once: npm run migrate:companies${env.demoMode ? ' (demo: npm run demo:reset)' : ''}`,
    );
  }
}

start().catch((err) => {
  console.error('[server] failed to start:', err.message);
  process.exit(1);
});
