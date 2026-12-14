import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createDashboardServer } from '../src/server.mjs';

const fromRepo = path => fileURLToPath(new URL(`../${path}`, import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [fromRepo('src/cli.mjs'), ...args], { encoding: 'utf8' });

test('CLI returns known reports for both native and legacy input, and exits nonzero for invalid input', async () => {
  const demo = cli(fromRepo('examples/demo.json'));
  assert.equal(demo.status, 0, demo.stderr);
  assert.deepEqual(JSON.parse(demo.stdout), JSON.parse(await readFile(fromRepo('examples/demo-report.json'), 'utf8')));
  const factory = cli(fromRepo('examples/factory-demo.json'));
  assert.equal(factory.status, 0, factory.stderr);
  assert.equal(JSON.parse(factory.stdout).uniqueRuns, 13);
  const invalid = cli(fromRepo('package.json'));
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /exactly one/);
  assert.equal(invalid.stdout, '');
  assert.match(cli().stderr, /Usage:/);
});

test('Factory HTTP exporter requires a read token before opening a connection', () => {
  const result = spawnSync(process.execPath, [fromRepo('examples/factory-export.mjs'),
    '--base-url', 'http://127.0.0.1:1', '--config', fromRepo('examples/factory-demo.json')], {
    env: { ...process.env, AGENTLEDGER_FACTORY_TOKEN: '' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Set AGENTLEDGER_FACTORY_TOKEN/);
});

async function dispatch(server, url, method = 'GET') {
  const request = { url, method };
  const result = { headers: {} };
  const response = {
    setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
    writeHead(status, headers = {}) {
      result.status = status;
      for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
      return this;
    },
    end(body) { result.body = body?.toString(); server.emit('responseReady'); },
  };
  const ready = once(server, 'responseReady');
  server.emit('request', request, response);
  await ready;
  return result;
}

test('dashboard serves the same engine with an allowlist and private local defaults', async () => {
  const server = createDashboardServer();
  const html = await dispatch(server, '/');
  assert.equal(html.status, 200);
  assert.match(html.body, /<title>Issue costs/);
  assert.match(html.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(html.headers['content-security-policy'], /worker-src 'self'/);
  assert.equal(html.headers['cache-control'], 'no-store');
  for (const path of ['/app.mjs', '/report-worker.mjs', '/styles.css', '/sdk/index.mjs', '/sdk/factory.mjs', '/sdk/value.mjs', '/sdk/history.mjs', '/sdk/budgets.mjs', '/factory-demo.json']) {
    const response = await dispatch(server, path, 'HEAD');
    assert.equal(response.status, 200);
    assert.equal(response.body, undefined);
    assert.ok(response.headers['content-length'] > 0);
  }
  assert.equal((await dispatch(server, '/live-runs.json')).status, 404);
  assert.equal((await dispatch(server, '/agentledger.sqlite')).status, 404);
  assert.equal((await dispatch(server, '/%2e%2e/package.json')).status, 404);
  assert.equal((await dispatch(server, '/', 'POST')).status, 404);
});
