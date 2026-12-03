import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth, readCookie, SESSION_COOKIE } from '../middleware/auth.middleware.js';
import { loginRateLimit } from '../middleware/rateLimit.middleware.js';
import * as authService from '../services/auth.service.js';

// Dashboard login. The session token lives in an httpOnly cookie, so page JavaScript
// (and anything injected into it) can never read it.
const router = Router();

const loginBody = z.strictObject({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.nodeEnv === 'production', // HTTPS only in production
  path: '/',
};

// POST /api/auth/login { email, password } -> sets the cookie, returns the user
router.post('/login', loginRateLimit, validate({ body: loginBody }), async (req, res) => {
  const { user, token } = await authService.login(req.validated.body.email, req.validated.body.password);
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: authService.SESSION_DAYS * 24 * 60 * 60 * 1000 });
  res.json({ data: user, demoMode: env.demoMode });
});

// POST /api/auth/logout -> deletes the session and the cookie
router.post('/logout', async (req, res) => {
  await authService.logout(readCookie(req, SESSION_COOKIE));
  res.clearCookie(SESSION_COOKIE, cookieOptions);
  res.status(204).end();
});

// GET /api/auth/me -> the logged-in user (401 if not logged in)
// demoMode tells the dashboard to show its demo-only buttons.
router.get('/me', requireAuth, (req, res) => {
  res.json({ data: req.user, demoMode: env.demoMode });
});

export default router;
