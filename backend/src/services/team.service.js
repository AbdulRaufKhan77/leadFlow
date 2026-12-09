import { User } from '../models/User.js';
import { Invite } from '../models/Invite.js';
import { Session } from '../models/Session.js';
import { Company } from '../models/Company.js';
import { AppError } from '../middleware/error.middleware.js';
import { createUser, hashToken, newToken } from './auth.service.js';

// Team: who can log in to a company's dashboard. The owner invites teammates by email;
// they set their own password from the link (no shared passwords).

export const INVITE_DAYS = 7;

// Everyone in the company, plus (for the owner) the invites not accepted yet.
export async function listTeam(companyId, { withInvites }) {
  const [members, invites] = await Promise.all([
    User.find({ companyId }).select('name email role lastLoginAt createdAt').sort({ createdAt: 1 }).lean(),
    withInvites
      ? Invite.find({ companyId, expiresAt: { $gt: new Date() } }).select('email name role expiresAt createdAt').sort({ createdAt: -1 }).lean()
      : [],
  ]);
  return {
    members: members.map(({ _id, ...m }) => ({ id: String(_id), ...m })),
    invites: invites.map(({ _id, ...i }) => ({ id: String(_id), ...i })),
  };
}

// Returns { invite, token }. Inviting the same email again replaces the old link.
export async function createInvite(companyId, { email, name }, invitedBy) {
  if (await User.exists({ email })) {
    throw new AppError(409, 'EMAIL_TAKEN', 'Someone with this email already has a LeadFlow login');
  }
  await Invite.deleteMany({ companyId, email });
  const token = newToken();
  const invite = await Invite.create({
    companyId,
    email,
    name,
    invitedBy,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
  });
  return { invite, token };
}

export async function cancelInvite(companyId, inviteId) {
  const { deletedCount } = await Invite.deleteOne({ _id: inviteId, companyId });
  if (!deletedCount) throw new AppError(404, 'NOT_FOUND', 'Invite not found');
}

// The owner can't be removed (and can't remove themselves), so a company always has one.
export async function removeMember(companyId, userId) {
  const user = await User.findOne({ _id: userId, companyId }).lean();
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Team member not found');
  if (user.role === 'owner') throw new AppError(409, 'CANNOT_REMOVE_OWNER', 'The owner can\'t be removed');
  await User.deleteOne({ _id: user._id });
  await Session.deleteMany({ userId: user._id }); // logged out at once
}

// What the "join" page shows before the password is chosen. null = invalid or expired link.
export async function invitePreview(token) {
  const invite = await findInvite(token);
  if (!invite) return null;
  const company = await Company.findById(invite.companyId).select('name').lean();
  return company && { email: invite.email, name: invite.name, companyName: company.name, invitedBy: invite.invitedBy };
}

// Creates the user from the invite and uses the invite up. Returns the user's id.
export async function acceptInvite(token, password) {
  const invite = await findInvite(token);
  if (!invite) throw new AppError(400, 'INVALID_LINK', 'This invite has expired or was already used. Ask for a new one');

  // Delete first, so two clicks at once can't both use it.
  const { deletedCount } = await Invite.deleteOne({ _id: invite._id });
  if (!deletedCount) throw new AppError(400, 'INVALID_LINK', 'This invite has expired or was already used. Ask for a new one');

  try {
    const user = await createUser({ companyId: invite.companyId, email: invite.email, name: invite.name, role: invite.role, password });
    return user.id;
  } catch (err) {
    if (err.code === 11000) throw new AppError(409, 'EMAIL_TAKEN', 'Someone with this email already has a LeadFlow login');
    throw err;
  }
}

function findInvite(token) {
  return Invite.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean();
}
