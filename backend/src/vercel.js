import { waitUntil } from '@vercel/functions';

// Entry point on Vercel (api/index.js re-exports this). Same app as server.js, but:
// - nothing runs between requests, so there's no dispatcher timer or inbox watcher. A scheduler
//   calls GET /api/cron/tick every minute instead (routes/cron.routes.js);
// - after every change (a new lead, a reply, a retry), due jobs run straight away, after the
//   response has been sent, so new-lead alerts and AI scores don't wait for the next tick;
// - one database connection is opened per instance and reused by the following requests.
//
// The app is loaded inside the handler, not with a top-level import: a configuration error
// (e.g. MONGODB_URI not set in Vercel) then comes back as a readable message instead of
// Vercel's bare FUNCTION_INVOCATION_FAILED page.

const AFTER_CHANGE_BUDGET_MS = 20_000;

let starting = null;

function start() {
  starting ??= (async () => {
    const [{ connectDatabase }, { createApp }, { drainDueEvents }] = await Promise.all([
      import('./config/database.js'),
      import('./app.js'),
      import('./services/automation.service.js'),
    ]);
    await connectDatabase();
    return { app: createApp(), drainDueEvents };
  })().catch((err) => {
    starting = null; // try again on the next request
    throw err;
  });
  return starting;
}

export default async function handler(req, res) {
  let app;
  let drainDueEvents;
  try {
    ({ app, drainDueEvents } = await start());
  } catch (err) {
    const config = /environment variable|FOLLOW_UP_DELAYS|DUPLICATE_WINDOW/.test(err.message);
    console.error('[vercel] cannot start:', err.message);
    res.statusCode = config ? 500 : 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        error: config
          ? { code: 'SERVER_MISCONFIGURED', message: `${err.message}. Add it in Vercel (Settings → Environment Variables), then redeploy.` }
          : { code: 'DATABASE_UNAVAILABLE', message: 'Database unavailable, please try again shortly' },
      }),
    );
    return;
  }

  removeRewriteParam(req);

  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    // Registered now (Vercel needs that during the request); runs once the response is sent.
    waitUntil(
      new Promise((resolve) => res.once('close', resolve)).then(() =>
        res.statusCode < 400 ? drainDueEvents(AFTER_CHANGE_BUDGET_MS).catch((err) => console.error('[outbox] run failed:', err.message)) : null,
      ),
    );
  }

  app(req, res);
}

// vercel.json rewrites /api/:path* to this function, and Vercel adds the matched part to the
// query: /api/dashboard/stats?days=7 arrives as ...?days=7&path=dashboard%2Fstats. The API
// rejects unknown query fields, so remove it again (only when it is exactly that added value).
// Vercel also puts its own parsed copy on req.query, which would hide Express's own parsing
// of req.url, so that copy is dropped and Express reads the cleaned URL.
export function removeRewriteParam(req) {
  if (Object.hasOwn(req, 'query')) delete req.query;
  if (!req.url.includes('path=')) return;
  const url = new URL(req.url, 'http://localhost');
  const added = decodeURIComponent(url.pathname.replace(/^\/api\/?/, ''));
  if (!url.searchParams.getAll('path').includes(added)) return;
  url.searchParams.delete('path', added);
  req.url = url.pathname + url.search;
}
