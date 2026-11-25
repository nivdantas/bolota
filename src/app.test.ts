import { afterAll, beforeAll, expect, test } from 'bun:test';
import { type AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { openStore } from './database/databaseInit.js';

const origin = 'http://localhost:5173';
const store = openStore({ path: ':memory:' });
const server = createApp({ store, origins: [origin], jwtSecret: 'test-only-secret' }).listen(0, '127.0.0.1');
let baseUrl: string;

beforeAll(async () => {
  if (!server.listening) await new Promise<void>(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  store.close();
});

test('the production entry app accepts only configured browser origins', async () => {
  const allowed = await fetch(`${baseUrl}/api/health`, { headers: { Origin: origin } });
  expect(allowed.status).toBe(200);
  expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
  const rejected = await fetch(`${baseUrl}/api/webhook`, {
    method: 'POST', headers: { Origin: 'https://example.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Olá' }),
  });
  expect(rejected.status).toBe(403);
  expect(rejected.headers.get('access-control-allow-origin')).toBeNull();
});

test('malformed or oversized JSON returns an actionable error without reflecting the body', async () => {
  async function send(body: string) {
    return fetch(`${baseUrl}/api/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  }
  const bad = await send('{"message":"private input"');
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ error: 'Invalid JSON body.', code: 'invalid_json' });
  const large = await send(JSON.stringify({ message: 'x'.repeat(25_000) }));
  expect(large.status).toBe(413);
  expect(await large.json()).toMatchObject({ code: 'body_too_large' });
});

test('staff sign-in rate limits repeated requests', async () => {
  for (let attempt = 0; attempt < 9; attempt++) {
    const result = await fetch(`${baseUrl}/api/staff/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (attempt < 8) expect(result.status).toBe(400);
    else {
      expect(result.status).toBe(429);
      expect(Number(result.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    await result.text();
  }
});
