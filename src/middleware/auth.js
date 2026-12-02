import { findUserBySessionToken } from '../sessions.js';

function readBearerToken(c) {
  const header = c.req.header('Authorization') ?? '';
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}

/** Sets c.var.user and c.var.token when the request carries a valid session. */
async function authenticate(c) {
  const token = readBearerToken(c);
  const user = token ? await findUserBySessionToken(token) : null;

  if (user) {
    c.set('user', user);
    c.set('token', token);
  }
}

/** Reads the session if there is one and carries on either way. */
export async function loadUser(c, next) {
  await authenticate(c);
  await next();
}

/** Answers 401 unless the request carries a valid session. */
export async function requireUser(c, next) {
  await authenticate(c);

  if (!c.get('user')) return c.json({ error: 'You need to log in first' }, 401);
  await next();
}
