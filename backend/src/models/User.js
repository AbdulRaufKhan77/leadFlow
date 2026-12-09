import mongoose from 'mongoose';

// Dashboard users. Each user belongs to one company and only sees that company's leads.
// The owner is created with `npm run create-company`; teammates join through an invite
// (Settings -> Team, models/Invite.js) or `npm run create-user`. No public sign-up yet.
//   owner  - the business owner: settings, API key, team
//   member - a salesperson: works the leads
export const USER_ROLES = ['owner', 'member'];

const userSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    // Unique across all companies: one login = one company.
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    // "scrypt$<salt hex>$<hash hex>" (services/auth.service.js). Never sent to clients.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: USER_ROLES, default: 'member' },
    lastLoginAt: { type: Date },
    // false only for someone who signed up on the website and hasn't clicked the link in the
    // confirmation email yet. Users created any other way have proven their email (invite link)
    // or were set up by the admin.
    emailVerified: { type: Boolean, default: true },
    // SHA-256 of the confirmation email's token, valid until emailVerificationExpiresAt.
    emailVerificationHash: { type: String, select: false },
    emailVerificationExpiresAt: { type: Date, select: false },
    // "Forgot password": SHA-256 of the emailed reset token, valid until passwordResetExpiresAt.
    // Only the newest link works; it's cleared once used.
    passwordResetHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
  },
  { timestamps: true, versionKey: false },
);

export const User = mongoose.model('User', userSchema);
