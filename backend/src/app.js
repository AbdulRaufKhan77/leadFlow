import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env } from './config/env.js';
import { requestLogger } from './middleware/logger.middleware.js';
import { cors } from './middleware/cors.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import healthRoutes from './routes/health.routes.js';
import leadRoutes from './routes/lead.routes.js';
import formRoutes from './routes/form.routes.js';
import automationRoutes from './routes/automation.routes.js';
import unsubscribeRoutes from './routes/unsubscribe.routes.js';
import authRoutes from './routes/auth.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import teamRoutes from './routes/team.routes.js';
import cronRoutes from './routes/cron.routes.js';
import hostedFormRoutes from './routes/hostedForm.routes.js';
import { demoApiRoutes, demoPageRoutes } from './routes/demo.routes.js';

// Built dashboard (cd dashboard && npm run build). Served at / when it exists.
const DASHBOARD_DIR = fileURLToPath(new URL('../../dashboard/dist', import.meta.url));

// Builds the Express app without starting it (server.js does that).
export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);
  app.use(requestLogger);
  app.use(cors);
  app.use(express.json({ limit: '100kb' }));

  // Old API test console at http://localhost:5000/console/ (backend/public/index.html). Development only.
  if (env.nodeEnv !== 'production') {
    app.use('/console', express.static(fileURLToPath(new URL('../public', import.meta.url))));
  }

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/dashboard', dashboardRoutes); // logged-in user or API key
  app.use('/api/settings', settingsRoutes); // view: anyone in the company; change: owner
  app.use('/api/team', teamRoutes); // view: anyone in the company; invite/remove: owner
  app.use('/api/forms', formRoutes); // public: website forms (form key in the URL)
  app.use('/api/leads', leadRoutes); // logged-in user or the company's API key
  app.use('/api/automation-events', automationRoutes); // logged-in user or the company's API key
  app.use('/api/unsubscribe', unsubscribeRoutes); // public, link in follow-up emails
  app.use('/api/cron', cronRoutes); // serverless hosting only: background work (needs CRON_SECRET)

  // Public lead form page hosted by LeadFlow: /f/<formKey>
  app.use('/f', hostedFormRoutes);

  // Demo mode only: the customer page and the demo helpers.
  if (env.demoMode) {
    app.use('/demo', demoPageRoutes);
    app.use('/api/demo', demoApiRoutes);
  }

  // Dashboard: static files, and index.html for its own page URLs (/leads/123, /stats, ...)
  // so a refresh or a shared link works. API URLs never get here.
  if (existsSync(DASHBOARD_DIR)) {
    app.use(express.static(DASHBOARD_DIR));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || !req.accepts('html')) return next();
      res.sendFile(`${DASHBOARD_DIR}/index.html`);
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
