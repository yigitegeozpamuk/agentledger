import test from 'node:test';
import assert from 'node:assert/strict';
import { createFactoryAuditReader, factoryAuditEndpoint } from '../src/factory-client.mjs';

const options = { baseUrl: 'https://factory.example', projectId: 'project', token: 'fixture-only' };
const page = () => new Response('{"events":[],"nextCursor":"next"}');

test('retries network, 429 and 503 with bounded delays and preserves the opaque cursor', async () => {
  let attempts = 0;
  const delays = [];
  const client = createFactoryAuditReader({ ...options, now: () => 0,
    wait: async delay => delays.push(delay), request: async (url, params) => {
      assert.equal(url.searchParams.get('before'), 'a/_+');
      assert.equal(params.headers.Authorization, 'Bearer fixture-only');
      assert.equal(params.redirect, 'manual');
      attempts++;
      if (attempts === 1) throw new Error('offline');
      if (attempts === 2) return new Response(null, { status: 429, headers: { 'Retry-After': '2' } });
      if (attempts === 3) return new Response(null, { status: 503 });
      return page();
    },
  });
  assert.equal((await client.readPage({ before: 'a/_+' })).nextCursor, 'next');
  assert.deepEqual(delays, [250, 2000, 1000]);
});

test('does not retry or follow redirects, auth failures, excessive Retry-After or invalid JSON', async () => {
  for (const [response, error] of [
    [new Response(null, { status: 302, headers: { location: 'https://other.example' } }), /HTTP 302/],
    [new Response(null, { status: 401 }), /HTTP 401/],
    [new Response(null, { status: 429, headers: { 'Retry-After': '300' } }), /HTTP 429/],
    [new Response('sensitive-body-contents'), /Factory audit page is not valid JSON/],
    [new Response('{}'), /events must be an array/],
  ]) {
    const client = createFactoryAuditReader({ ...options, wait: () => assert.fail('Unexpected retry'), request: async () => response });
    await assert.rejects(client.readPage(), error);
  }
});

test('rejects excess response bytes, interrupted requests, unsafe origins and missing credentials', async () => {
  const oversized = createFactoryAuditReader({ ...options, request: async () => new Response(null, {
    headers: { 'Content-Length': String(8 * 1024 * 1024 + 1) },
  }) });
  await assert.rejects(oversized.readPage(), /8 MiB/);
  assert.throws(() => factoryAuditEndpoint('http://factory.example', 'p'), /HTTPS/);
  assert.throws(() => factoryAuditEndpoint('https://user:pass@factory.example', 'p'), /without credentials/);
  assert.throws(() => factoryAuditEndpoint('https://factory.example/path', 'p'), /origin/);
  assert.throws(() => factoryAuditEndpoint('https://factory.example', '..'), /Invalid factoryProjectId/);
  assert.throws(() => createFactoryAuditReader({ ...options, token: '' }), /AGENTLEDGER_FACTORY_TOKEN/);
  assert.match(factoryAuditEndpoint('http://127.0.0.1:4141', 'p/q'), /p%2Fq/);
  const controller = new AbortController();
  controller.abort();
  const client = createFactoryAuditReader({ ...options, request: () => assert.fail('request was called') });
  await assert.rejects(client.readPage({ signal: controller.signal }), { name: 'AbortError' });
});
