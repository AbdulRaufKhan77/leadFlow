import mongoose from 'mongoose';

// One document per logged-in browser. The browser holds a random token in a cookie;
// only its SHA-256 hash is stored, so a database leak doesn't leak working sessions.
// Logging out deletes the document; MongoDB removes expired ones by itself (TTL index).
const sessionSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
);

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model('Session', sessionSchema);
