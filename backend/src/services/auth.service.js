import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { User } from '../models/User.js';
import { Session } from '../models/Session.js';
import { Company } from '../models/Company.js';
import { AppError } from '../middleware/error.middleware.js';

const scryptAsync = promisify(scrypt);

export const SESSION_DAYS = 30;
export const MIN_PASSWORD_LENGTH = 10;

// ---------------------------------------------------------------------------
// Passwords: scrypt (built into Node), random salt per user.
// ---------------------------------------------------------------------------

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

// Used when the email doesn't exist, so a wrong email takes as long as a wrong password
// (otherwise response timing would reveal which emails have accounts).
const DUMMY_HASH = await hashPassword('dummy-password-for-timing');

// ---------------------------------------------------------------------------
// Login / sessions
// ---------------------------------------------------------------------------

// Returns { user, token }. The same error for "no such user" and "wrong password".
export async function login(email, password) {
  const user = await User.findOne({ email: email.trim().toLowerCase() }).select('+passwordHash');
  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  const company = user && (await Company.findById(user.companyId).select('name status').lean());
  if (!user || !ok || !company) throw new AppError(401, 'INVALID_LOGIN', 'Invalid email or password');

  // Only said after the right password, so these don't reveal anything to a stranger.
  if (!user.emailVerified) {
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please confirm your email first: open the link we emailed you. No email? Sign up again with the same address to get a new link');
  }
  if (company.status === 'pending') {
    throw new AppError(403, 'COMPANY_PENDING', "Your account is waiting for approval. We'll email you as soon as it's ready");
  }

  return { user: publicUser(user, company), token: await createSession(user._id) };
}

// Logs a user in: returns the token for the session cookie.
export async function createSession(userId) {
  const token = newToken();
  await Session.create({
    tokenHash: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000),
  });
  await User.updateOne({ _id: userId }, { $set: { lastLoginAt: new Date() } });
  return token;
}

export async function logout(token) {
  if (token) await Session.deleteOne({ tokenHash: hashToken(token) });
}

// Returns the user for a session token, or null if missing/expired.
export async function userForToken(token) {
  if (!token) return null;
  const session = await Session.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean();
  if (!session) return null;
  const user = await User.findById(session.userId).lean();
  if (!user) return null;
  const company = await Company.findById(user.companyId).select('name status').lean();
  return company && company.status !== 'pending' ? publicUser(user, company) : null;
}

// ---------------------------------------------------------------------------
// Forgot password
// ---------------------------------------------------------------------------

export const RESET_LINK_MINUTES = 60;

// Returns { user, token } to email, or null when no user has this email.
// A new link replaces the previous one.
export async function startPasswordReset(email) {
  const user = await User.findOne({ email: email.trim().toLowerCase() }).lean();
  if (!user) return null;
  const token = newToken();
  await User.updateOne(
    { _id: user._id },
    { $set: { passwordResetHash: hashToken(token), passwordResetExpiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000) } },
  );
  return { user, token };
}

// Sets the new password, uses up the link, and logs the user out everywhere (whoever knew the
// old password is logged out too).
export async function resetPassword(token, password) {
  const user = await User.findOneAndUpdate(
    { passwordResetHash: hashToken(token), passwordResetExpiresAt: { $gt: new Date() } },
    // The link came by email, so it also proves the email address.
    { $set: { passwordHash: await hashPassword(password), emailVerified: true }, $unset: { passwordResetHash: 1, passwordResetExpiresAt: 1 } },
  ).lean();
  if (!user) throw new AppError(400, 'INVALID_LINK', 'This link has expired or was already used. Ask for a new one');
  await Session.deleteMany({ userId: user._id });
  return { email: user.email };
}

// emailVerified: false only for website sign-ups (services/signup.service.js).
export async function createUser({ companyId, email, name, password, role, emailVerified = true }) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const company = await Company.findById(companyId).select('name').lean();
  if (!company) throw new Error(`Company ${companyId} not found`);
  const user = await User.create({ companyId, email, name, role, emailVerified, passwordHash: await hashPassword(password) });
  return publicUser(user, company);
}

export function newToken() {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

// What the API and dashboard know about the logged-in user. companyId scopes every query.
export function publicUser(user, company) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    companyId: String(user.companyId),
    companyName: company.name,
  };
}
