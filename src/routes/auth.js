import { Hono } from 'hono';
import { getDb } from '../db.js';
import { hashPassword, verifyPassword, DUMMY_HASH } from '../security.js';
import { createSession, deleteSession } from '../sessions.js';
import { toPublicUser } from '../users.js';
import { requireUser } from '../middleware/auth.js';
import { validate, signupSchema, loginSchema } from '../validation.js';

export const authRoutes = new Hono();

authRoutes.post('/signup', validate('json', signupSchema), async (c) => {
  const { email, password } = c.req.valid('json');
  const passwordHash = await hashPassword(password);

  try {
    const { insertedId } = await getDb()
      .collection('users')
      .insertOne({ email, passwordHash, createdAt: new Date() });

    return c.json({ user: toPublicUser({ _id: insertedId, email }) }, 201);
  } catch (err) {
    // The unique index on email is what actually guarantees no duplicates
    if (err.code === 11000) {
      return c.json({ error: 'An account with this email already exists' }, 409);
    }
    throw err;
  }
});

authRoutes.post('/login', validate('json', loginSchema), async (c) => {
  const { email, password } = c.req.valid('json');

  const user = await getDb().collection('users').findOne({ email });
  const passwordMatches = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);

  // The same answer for an unknown email and a wrong password, so emails cannot be guessed
  if (!user || !passwordMatches) {
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const { token, expiresAt } = await createSession(user._id);
  return c.json({ user: toPublicUser(user), token, expiresAt }, 200);
});

authRoutes.post('/logout', requireUser, async (c) => {
  await deleteSession(c.get('token'));
  return c.json({ message: 'Logged out' }, 200);
});

authRoutes.get('/me', requireUser, (c) => {
  return c.json({ user: toPublicUser(c.get('user')) }, 200);
});
