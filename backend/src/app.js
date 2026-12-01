import express from 'express';
import { fileURLToPath } from 'node:url';
import { env } from './config/env.js';
import { requestLogger } from './middleware/logger.middleware.js';
import { cors } from './middleware/cors.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import healthRoutes from './routes/health.routes.js';
import leadRoutes from './routes/lead.routes.js';
import automationRoutes from './routes/automation.routes.js';
import unsubscribeRoutes from './routes/unsubscribe.routes.js';

// Builds the Express app without starting it (server.js does that).
export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);
  app.use(requestLogger);
  app.use(cors);
  app.use(express.json({ limit: '100kb' }));

  // Test console at http://localhost:5000/ (backend/public/index.html). Development only.
  if (env.nodeEnv !== 'production') {
    app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  }

  app.use('/api/health', healthRoutes);
  app.use('/api/leads', leadRoutes);
  app.use('/api/automation-events', automationRoutes); // all admin (API key)
  app.use('/api/unsubscribe', unsubscribeRoutes); // public, link in follow-up emails

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
