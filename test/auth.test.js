import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Tests use their own database so real accounts are never touched
process.env.DB_NAME = 'arcade_test_auth';

const { app } = await import('../src/app.js');
const { connectDb, closeDb } = await import('../src/db.js');

let db;

before(async () => {
  db = await connectDb();
  await db.collection('users').deleteMany({});
  await db.collection('sessions').deleteMany({});
});

after(async () => {
  await db.collection('users').deleteMany({});
  await db.collection('sessions').deleteMany({});
  await closeDb();
});

function send(method, path, { body, token, raw } = {}) {
  const headers = {};
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return app.request(path, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
}

const signup = (email, password = 'correct horse') =>
  send('POST', '/api/auth/signup', { body: { email, password } });
const login = (email, password = 'correct horse') =>
  send('POST', '/api/auth/login', { body: { email, password } });

test('signup creates an account and answers 201 without the password', async () => {
  const res = await signup('ada@example.com');
  assert.equal(res.status, 201);

  const body = await res.json();
  assert.equal(body.user.email, 'ada@example.com');
  assert.equal(typeof body.user.id, 'string');
  assert.equal(JSON.stringify(body).includes('passwordHash'), false);
  assert.equal(JSON.stringify(body).includes('correct horse'), false);
});

test('the password is stored as a bcrypt hash, never as plain text', async () => {
  await signup('hash@example.com', 'plain-text-secret');
  const stored = await db.collection('users').findOne({ email: 'hash@example.com' });

  assert.match(stored.passwordHash, /^\$2[aby]\$/);
  assert.notEqual(stored.passwordHash, 'plain-text-secret');
  assert.equal(JSON.stringify(stored).includes('plain-text-secret'), false);
});

test('signing up twice with the same email answers 409, even in different case', async () => {
  await signup('dupe@example.com');
  assert.equal((await signup('dupe@example.com')).status, 409);
  assert.equal((await signup('  DUPE@Example.com ')).status, 409);
  assert.equal(await db.collection('users').countDocuments({ email: 'dupe@example.com' }), 1);
});

test('the database itself refuses a duplicate email', async () => {
  await signup('index@example.com');
  await assert.rejects(
    db.collection('users').insertOne({ email: 'index@example.com', passwordHash: 'x' }),
    { code: 11000 }
  );
});

test('signup rejects bad input with 400 and says what is wrong', async () => {
  for (const body of [
    {},
    { email: 'not-an-email', password: 'long enough' },
    { email: 'short@example.com', password: 'short' },
    { email: 'long@example.com', password: 'x'.repeat(73) },
    { email: 42, password: 'long enough' },
    { email: 'missing@example.com' },
  ]) {
    const res = await send('POST', '/api/auth/signup', { body });
    assert.equal(res.status, 400, JSON.stringify(body));
    const { error, details } = await res.json();
    assert.equal(error, 'Invalid input');
    assert.ok(details.length > 0);
  }
});

test('a request body that is not JSON answers 400', async () => {
  const res = await send('POST', '/api/auth/signup', { raw: '{not json' });
  assert.equal(res.status, 400);
});

test('login answers 200 with the user and a session token', async () => {
  await signup('login@example.com');
  const res = await login('login@example.com');
  assert.equal(res.status, 200);

  const body = await res.json();
  assert.equal(body.user.email, 'login@example.com');
  assert.match(body.token, /^[0-9a-f]{64}$/);
  assert.ok(new Date(body.expiresAt) > new Date());
  assert.equal(JSON.stringify(body).includes('passwordHash'), false);
});

test('the session is stored by hash, so the token itself is not in the database', async () => {
  await signup('stored@example.com');
  const { token } = await (await login('stored@example.com')).json();

  const sessions = await db.collection('sessions').find().toArray();
  assert.equal(JSON.stringify(sessions).includes(token), false);
});

test('login answers 401 for a wrong password and for an unknown email alike', async () => {
  await signup('wrong@example.com');

  const wrong = await login('wrong@example.com', 'not the password');
  const unknown = await login('nobody@example.com');

  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
});

test('login rejects bad input with 400', async () => {
  assert.equal((await send('POST', '/api/auth/login', { body: { email: 'x' } })).status, 400);
  assert.equal((await send('POST', '/api/auth/login', { body: {} })).status, 400);
});

test('me returns the logged-in user', async () => {
  await signup('me@example.com');
  const { token } = await (await login('me@example.com')).json();

  const res = await send('GET', '/api/auth/me', { token });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.email, 'me@example.com');
});

test('me answers 401 without a session, with a bad token, or with the wrong scheme', async () => {
  assert.equal((await send('GET', '/api/auth/me')).status, 401);
  assert.equal((await send('GET', '/api/auth/me', { token: 'f'.repeat(64) })).status, 401);

  const res = await app.request('/api/auth/me', { headers: { Authorization: 'Basic abc' } });
  assert.equal(res.status, 401);
});

test('logout answers 200 and the session stops working', async () => {
  await signup('out@example.com');
  const { token } = await (await login('out@example.com')).json();
  assert.equal((await send('GET', '/api/auth/me', { token })).status, 200);

  assert.equal((await send('POST', '/api/auth/logout', { token })).status, 200);

  assert.equal((await send('GET', '/api/auth/me', { token })).status, 401);
  assert.equal((await send('POST', '/api/auth/logout', { token })).status, 401);
});

test('logging out one session leaves the same user logged in elsewhere', async () => {
  await signup('two@example.com');
  const first = (await (await login('two@example.com')).json()).token;
  const second = (await (await login('two@example.com')).json()).token;

  await send('POST', '/api/auth/logout', { token: first });

  assert.equal((await send('GET', '/api/auth/me', { token: first })).status, 401);
  assert.equal((await send('GET', '/api/auth/me', { token: second })).status, 200);
});

test('logout answers 401 when nobody is logged in', async () => {
  assert.equal((await send('POST', '/api/auth/logout')).status, 401);
});

test('an expired session is refused', async () => {
  await signup('expired@example.com');
  const { token } = await (await login('expired@example.com')).json();

  await db.collection('sessions').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

  assert.equal((await send('GET', '/api/auth/me', { token })).status, 401);
});

test('sessions are removed automatically after they expire', async () => {
  const indexes = await db.collection('sessions').indexes();
  const ttl = indexes.find((index) => index.key.expiresAt === 1);
  assert.equal(ttl.expireAfterSeconds, 0);
});
