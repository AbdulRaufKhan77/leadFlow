import { User } from '../models/User.js';
import { Company } from '../models/Company.js';
import { AppError } from '../middleware/error.middleware.js';
import { env } from '../config/env.js';
import { createCompany } from './company.service.js';
import { createUser, hashToken, newToken } from './auth.service.js';

// Sign-up page: a business creates its company and becomes its owner.
//   1. signUp: company (pending approval) + owner (email not confirmed yet) + confirmation link
//   2. verifyEmail: the owner clicks the link
//   3. approveCompany: the LeadFlow admin approves it (npm run approve-company)
// The owner then invites the team from Settings -> Team.

export const VERIFY_LINK_HOURS = 24;

// Returns what to email, without saying anything to the visitor (the page always answers
// "check your email", so it can't be used to find out who has an account):
//   { kind: 'created', user, token }   new company: send the confirmation link
//   { kind: 'resent', user, token }    signed up before but never confirmed: send a new link
//   { kind: 'exists', user }           already has a login: tell them to log in instead
export async function signUp({ companyName, name, email, password }) {
  const existing = await User.findOne({ email }).lean();
  // === false: users from before sign-up existed have no such field, and they're confirmed.
  if (existing && existing.emailVerified === false) return { kind: 'resent', user: existing, token: await newVerificationToken(existing._id) };
  if (existing) return { kind: 'exists', user: existing };

  const { company } = await createCompany({
    name: companyName,
    status: env.signupRequiresApproval ? 'pending' : 'active',
    salesEmails: [email], // new-lead alerts go to the owner until they change it
    aiMonthlyLimit: env.signupAiMonthlyLimit,
  });
  try {
    const user = await createUser({ companyId: company._id, email, name, role: 'owner', password, emailVerified: false });
    return { kind: 'created', user, token: await newVerificationToken(user.id) };
  } catch (err) {
    await Company.deleteOne({ _id: company._id }); // don't leave a company nobody can log into
    if (err.code === 11000) return { kind: 'exists', user: await User.findOne({ email }).lean() }; // signed up twice at once
    throw err;
  }
}

async function newVerificationToken(userId) {
  const token = newToken();
  await User.updateOne(
    { _id: userId },
    { $set: { emailVerificationHash: hashToken(token), emailVerificationExpiresAt: new Date(Date.now() + VERIFY_LINK_HOURS * 3600_000) } },
  );
  return token;
}

// Confirms the email. Returns { user, company }: company.status says whether they can log in yet.
export async function verifyEmail(token) {
  const user = await User.findOneAndUpdate(
    { emailVerificationHash: hashToken(token), emailVerificationExpiresAt: { $gt: new Date() } },
    { $set: { emailVerified: true }, $unset: { emailVerificationHash: 1, emailVerificationExpiresAt: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!user) {
    throw new AppError(400, 'INVALID_LINK', 'This link has expired or was already used. Sign up again with the same email to get a new one');
  }
  const company = await Company.findById(user.companyId).select('name status').lean();
  if (!company) throw new AppError(400, 'INVALID_LINK', 'This account no longer exists');
  return { user, company };
}

// Companies waiting for approval, oldest first, with their owner.
export async function pendingCompanies() {
  const companies = await Company.find({ status: 'pending' }).select('name createdAt').sort({ createdAt: 1 }).lean();
  const owners = await User.find({ companyId: { $in: companies.map((c) => c._id) }, role: 'owner' }).lean();
  return companies.map((company) => ({ company, owner: owners.find((o) => String(o.companyId) === String(company._id)) }));
}

// Finds a company by its id or its owner's email.
export async function findCompany(idOrEmail) {
  if (/^[a-f\d]{24}$/i.test(idOrEmail)) return Company.findById(idOrEmail).lean();
  const owner = await User.findOne({ email: idOrEmail.trim().toLowerCase() }).lean();
  return owner && Company.findById(owner.companyId).lean();
}

export async function approveCompany(companyId) {
  await Company.updateOne({ _id: companyId }, { $set: { status: 'active' } });
  return User.findOne({ companyId, role: 'owner' }).lean();
}

// Deletes a sign-up that won't be approved: the company and its users. Only pending ones.
export async function rejectCompany(companyId) {
  const { deletedCount } = await Company.deleteOne({ _id: companyId, status: 'pending' });
  if (!deletedCount) throw new Error('Only companies waiting for approval can be rejected');
  await User.deleteMany({ companyId });
}
