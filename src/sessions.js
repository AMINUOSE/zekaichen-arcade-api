import { getDb } from './db.js';
import { createSessionToken, hashToken } from './security.js';

export const SESSION_DAYS = 7;

/** Starts a session and returns the token to give to the client. */
export async function createSession(userId) {
  const token = createSessionToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);

  await getDb().collection('sessions').insertOne({
    tokenHash: hashToken(token),
    userId,
    createdAt: now,
    expiresAt,
  });

  return { token, expiresAt };
}

/** The user a token belongs to, or null if the token is unknown or expired. */
export async function findUserBySessionToken(token) {
  const db = getDb();
  const session = await db.collection('sessions').findOne({ tokenHash: hashToken(token) });
  if (!session || session.expiresAt <= new Date()) return null;

  return db.collection('users').findOne({ _id: session.userId });
}

export async function deleteSession(token) {
  await getDb().collection('sessions').deleteOne({ tokenHash: hashToken(token) });
}
