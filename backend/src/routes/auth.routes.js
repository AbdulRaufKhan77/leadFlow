import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth, readCookie, SESSION_COOKIE } from '../middleware/auth.middleware.js';
import { linkRateLimit, loginRateLimit, resetEmailRateLimit, signupRateLimit } from '../middleware/rateLimit.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import * as authService from '../services/auth.service.js';
import * as teamService from '../services/team.service.js';
import * as signupService from '../services/signup.service.js';
import { sendMailInBackground } from '../services/mail.service.js';

// Dashboard login. The session token lives in an httpOnly cookie, so page JavaScript
// (and anything injected into it) can never read it.
const router = Router();

const loginBody = z.strictObject({
  email: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(200),
});

const newPassword = z
  .string()
  .min(authService.MIN_PASSWORD_LENGTH, `Password must be at least ${authService.MIN_PASSWORD_LENGTH} characters`)
  .max(200);
// Tokens are 32 random bytes in base64url (43 characters).
const linkToken = z.string().regex(/^[\w-]{43}$/, 'Invalid link');

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.nodeEnv === 'production', // HTTPS only in production
  path: '/',
};

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: authService.SESSION_DAYS * 24 * 60 * 60 * 1000 });
}

// POST /api/auth/login { email, password } -> sets the cookie, returns the user
router.post('/login', loginRateLimit, validate({ body: loginBody }), async (req, res) => {
  const { user, token } = await authService.login(req.validated.body.email, req.validated.body.password);
  setSessionCookie(res, token);
  res.json({ data: user, demoMode: env.demoMode });
});

// POST /api/auth/forgot-password { email } -> 202, always the same answer, so nobody can use it
// to find out which emails have an account. The email is sent after the response.
router.post(
  '/forgot-password',
  resetEmailRateLimit,
  validate({ body: z.strictObject({ email: z.string().trim().min(1).max(200) }) }),
  async (req, res) => {
    const reset = await authService.startPasswordReset(req.validated.body.email);
    if (reset) {
      const link = `${env.publicBaseUrl}/reset-password?token=${reset.token}`;
      sendMailInBackground({
        to: reset.user.email,
        subject: 'Reset your LeadFlow password',
        text: [
          `Hi ${reset.user.name},`,
          '',
          'Someone (hopefully you) asked to reset your LeadFlow password. Choose a new one here:',
          link,
          '',
          `The link works for ${authService.RESET_LINK_MINUTES} minutes and only once.`,
          "If you didn't ask for this, ignore this email: your password stays the same.",
        ].join('\n'),
      });
    }
    res.status(202).json({ data: { message: 'If that email has a LeadFlow login, a reset link is on its way.' } });
  },
);

// POST /api/auth/reset-password { token, password } -> 200. The user then logs in.
router.post(
  '/reset-password',
  linkRateLimit,
  validate({ body: z.strictObject({ token: linkToken, password: newPassword }) }),
  async (req, res) => {
    const { email } = await authService.resetPassword(req.validated.body.token, req.validated.body.password);
    res.json({ data: { email } });
  },
);

// POST /api/auth/signup { companyName, name, email, password } -> 202, always the same answer
// (so it can't be used to find out who has an account). What happens is said by email:
// a confirmation link, or "you already have a login".
const signupBody = z.strictObject({
  companyName: z.string().trim().min(1, 'Business name is required').max(100),
  name: z.string().trim().min(1, 'Your name is required').max(100),
  email: z.string().trim().toLowerCase().pipe(z.email({ message: 'Invalid email address' })),
  password: newPassword,
});

router.post('/signup', signupRateLimit, validate({ body: signupBody }), async (req, res) => {
  const result = await signupService.signUp(req.validated.body);
  const { user } = result;

  if (result.kind === 'exists') {
    sendMailInBackground({
      to: user.email,
      subject: 'You already have a LeadFlow login',
      text: [
        `Hi ${user.name},`,
        '',
        'Someone (hopefully you) tried to sign up to LeadFlow with this email, but it already has a login.',
        `Log in: ${env.publicBaseUrl}/login`,
        `Forgot your password? ${env.publicBaseUrl}/forgot-password`,
        '',
        "If this wasn't you, you can ignore this email. Nothing has changed.",
      ].join('\n'),
    });
  } else {
    sendMailInBackground({
      to: user.email,
      subject: 'Confirm your email for LeadFlow',
      text: [
        `Hi ${user.name},`,
        '',
        'Thanks for signing up to LeadFlow. Please confirm your email address:',
        `${env.publicBaseUrl}/verify-email?token=${result.token}`,
        '',
        `The link works for ${signupService.VERIFY_LINK_HOURS} hours.`,
        "If you didn't sign up, ignore this email and no account will be created.",
      ].join('\n'),
    });
  }

  res.status(202).json({ data: { message: 'Check your email: we sent you a link to confirm your address.' } });
});

// POST /api/auth/verify-email { token } -> { data: { status, user? } }
//   status 'active': logged in (cookie set), user is returned
//   status 'pending': confirmed, but the account waits for the LeadFlow admin's approval
router.post('/verify-email', linkRateLimit, validate({ body: z.strictObject({ token: linkToken }) }), async (req, res) => {
  const { user, company } = await signupService.verifyEmail(req.validated.body.token);

  if (company.status === 'pending') {
    const notice = [
      `New LeadFlow sign-up waiting for approval:`,
      '',
      `Company: ${company.name}`,
      `Owner:   ${user.name} <${user.email}>`,
      '',
      `Approve: npm run approve-company -- ${company._id}`,
      `Reject:  npm run approve-company -- --reject ${company._id}`,
    ].join('\n');
    console.log(`[signup] ${company.name} (${company._id}) confirmed its email and is waiting for approval`);
    if (env.adminEmail) sendMailInBackground({ to: env.adminEmail, subject: `New sign-up: ${company.name}`, text: notice });
    return res.json({ data: { status: 'pending', companyName: company.name } });
  }

  const token = await authService.createSession(user._id);
  setSessionCookie(res, token);
  res.json({ data: { status: 'active', user: await authService.userForToken(token) }, demoMode: env.demoMode });
});

// GET /api/auth/invite?token=... -> who invited whom, for the "join" page
router.get('/invite', linkRateLimit, validate({ query: z.strictObject({ token: linkToken }) }), async (req, res) => {
  const invite = await teamService.invitePreview(req.validated.query.token);
  if (!invite) throw new AppError(400, 'INVALID_LINK', 'This invite has expired or was already used. Ask for a new one');
  res.json({ data: invite });
});

// POST /api/auth/accept-invite { token, password } -> creates the user, logs them in
router.post(
  '/accept-invite',
  linkRateLimit,
  validate({ body: z.strictObject({ token: linkToken, password: newPassword }) }),
  async (req, res) => {
    const userId = await teamService.acceptInvite(req.validated.body.token, req.validated.body.password);
    const token = await authService.createSession(userId);
    setSessionCookie(res, token);
    res.status(201).json({ data: await authService.userForToken(token), demoMode: env.demoMode });
  },
);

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
