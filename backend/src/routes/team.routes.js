import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { validate } from '../middleware/validation.middleware.js';
import { requireAuth, requireOwner } from '../middleware/auth.middleware.js';
import * as teamService from '../services/team.service.js';
import { sendMail } from '../services/mail.service.js';

// Settings -> Team. Everyone sees who's on the team; only the owner invites and removes.
const router = Router();
router.use(requireAuth);

const idParams = z.strictObject({ id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id') });

const inviteBody = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email({ message: 'Invalid email address' })),
  name: z.string().trim().min(1, 'Name is required').max(100),
});

// GET /api/team -> { data: { members, invites } } (invites: owner only, otherwise [])
router.get('/', async (req, res) => {
  res.json({ data: await teamService.listTeam(req.user.companyId, { withInvites: req.user.role === 'owner' }) });
});

// POST /api/team/invites (owner) { email, name } -> 201 { data: { invite, inviteUrl, emailSent } }
// The link is also returned, so the owner can send it another way (WhatsApp) if the email doesn't arrive.
router.post('/invites', requireOwner, validate({ body: inviteBody }), async (req, res) => {
  const { invite, token } = await teamService.createInvite(req.user.companyId, req.validated.body, req.user.name);
  const inviteUrl = `${env.publicBaseUrl}/accept-invite?token=${token}`;

  let emailSent = true;
  try {
    await sendMail({
      to: invite.email,
      subject: `${req.user.name} invited you to ${req.user.companyName} on LeadFlow`,
      text: [
        `Hi ${invite.name},`,
        '',
        `${req.user.name} invited you to see and work the leads of ${req.user.companyName} on LeadFlow.`,
        'Choose your password here to join:',
        inviteUrl,
        '',
        `The link works for ${teamService.INVITE_DAYS} days.`,
      ].join('\n'),
    });
  } catch (err) {
    console.error(`[team] invite email to ${invite.email} failed: ${err.message}`);
    emailSent = false;
  }

  res.status(201).json({
    data: {
      invite: { id: String(invite._id), email: invite.email, name: invite.name, role: invite.role, expiresAt: invite.expiresAt },
      inviteUrl,
      emailSent,
    },
  });
});

// DELETE /api/team/invites/:id (owner) -> 204; the link stops working
router.delete('/invites/:id', requireOwner, validate({ params: idParams }), async (req, res) => {
  await teamService.cancelInvite(req.user.companyId, req.validated.params.id);
  res.status(204).end();
});

// DELETE /api/team/members/:id (owner) -> 204; they're logged out at once
router.delete('/members/:id', requireOwner, validate({ params: idParams }), async (req, res) => {
  await teamService.removeMember(req.user.companyId, req.validated.params.id);
  res.status(204).end();
});

export default router;
