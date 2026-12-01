import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDatabase() {
  mongoose.connection.on('disconnected', () => console.warn('[db] disconnected'));
  mongoose.connection.on('reconnected', () => console.log('[db] reconnected'));
  mongoose.connection.on('error', (err) => console.error('[db] error:', err.message));

  // Fail fast at startup instead of hanging if MongoDB is unreachable.
  await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 5000 });
  console.log(`[db] connected to "${mongoose.connection.name}"`);
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
  console.log('[db] connection closed');
}

// Used by the health check. Pings the server rather than trusting the cached connection state.
export async function checkDatabase() {
  if (mongoose.connection.readyState !== 1) {
    return false;
  }
  try {
    await mongoose.connection.db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
