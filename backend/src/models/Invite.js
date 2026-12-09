import mongoose from 'mongoose';

// An invitation for someone to join a company's dashboard (Settings -> Team, owner only).
// The emailed link holds a random token; only its SHA-256 hash is stored. Accepting it creates
// the user and deletes the invite. MongoDB removes expired invites by itself (TTL index).
const inviteSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ['member'], default: 'member' },
    tokenHash: { type: String, required: true, unique: true },
    invitedBy: { type: String, required: true }, // the owner's name, shown in the email
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
);

inviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Invite = mongoose.model('Invite', inviteSchema);
