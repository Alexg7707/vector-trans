import assert from 'node:assert/strict';
import test from 'node:test';
import handler from './api/request.js';

// Exercise the entry point used by the deployment, including its response headers.
async function send(t, { method = 'POST', type = 'application/json', body = '{}' } = {}) {
  const provider = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected provider call');
  });
  const response = {
    headers: new Headers(),
    setHeader(key, value) { this.headers.set(key, value); },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; },
  };
  await handler({ method, headers: { 'content-type': type }, body }, response);
  assert.equal(provider.mock.callCount(), 0);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(typeof response.payload.error, 'string');
  assert.ok(response.payload.error.length > 0);
  assert.equal(response.payload.ok, undefined);
  return response;
}

test('the public request endpoint only accepts POST', async t => {
  const response = await send(t, { method: 'GET' });
  assert.equal(response.statusCode, 405);
  assert.equal(response.headers.get('allow'), 'POST');
});

test('unsupported request formats get 415 before parsing', async t => {
  const response = await send(t, { type: 'text/plain', body: 'not JSON' });
  assert.equal(response.statusCode, 415);
});

test('the endpoint returns a JSON error for a truncated request', async t => {
  const response = await send(t, { body: '{"cargo":' });
  assert.equal(response.statusCode, 400);
});

test('the 8000-byte body limit counts UTF-8 bytes, not characters', async t => {
  const body = JSON.stringify({ comment: 'я'.repeat(4000) });
  assert.ok(body.length < 8000);
  assert.ok(Buffer.byteLength(body) > 8000);
  const response = await send(t, { body });
  assert.equal(response.statusCode, 413);
});
