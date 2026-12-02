import { test } from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/app.js';

test('the health check answers 200', async () => {
  const res = await app.request('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('an unknown route answers 404 as JSON', async () => {
  const res = await app.request('/api/nope');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Not found' });
});
