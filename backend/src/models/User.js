import mongoose from 'mongoose';

// Dashboard users. Each user belongs to one company and only sees that company's leads.
// Created with `npm run create-company` (the owner) and `npm run create-user` (no public sign-up yet).
//   owner  - the business owner
//   member - a salesperson
// Roles are stored now; the dashboard treats both the same until team management is built.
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
  },
  { timestamps: true, versionKey: false },
);

export const User = mongoose.model('User', userSchema);
