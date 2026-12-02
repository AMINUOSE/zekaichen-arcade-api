import bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';

const SALT_ROUNDS = 10;

/** Hashes a password with bcrypt. This is the only place passwords are encrypted. */
export function hashPassword(password) {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/** Checks a password against a hash made by hashPassword. */
export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/** A hash nobody can match, used so a login for an unknown email takes as long as a real one. */
export const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString('hex'), SALT_ROUNDS);

/** A random value handed to the client. Only its hash is stored in the database. */
export function createSessionToken() {
  return randomBytes(32).toString('hex');
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
