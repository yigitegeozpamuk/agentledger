import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFactoryAuditReader } from '../src/factory-client.mjs';
import { LedgerStore } from '../src/storage.mjs';
import { syncFactory } from '../src/sync.mjs';

// The published Factory package and its HTTP route run entirely within this test process.
test('Factory producer, LibSQL storage, authenticated HTTP, incremental SQLite sync and budget alerts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agentledger-factory-ci-'));
  process.env.MASTRA_TELEMETRY_DISABLED = '1';
  process.env.MASTRA_APP_DATA_DIR = join(dir, 'mastra');
  for (const key of ['MASTRA_PLATFORM_SECRET_KEY', 'MASTRA_PLATFORM_ACCESS_TOKEN', 'MASTRA_PROJECT_ID',
    'MASTRACODE_ALLOWED_ORIGINS', 'MASTRA_PLATFORM_API_KEY']) delete process.env[key];
  const originalFetch = globalThis.fetch;
  const unexpectedRequests = [];
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
      unexpectedRequests.push(url.origin);
      throw new Error('Factory integration test permits loopback fetch requests only');
    }
    return originalFetch(input, init);
  };
  let factory;
  let factoryStorage;
  let ledger;
  let server;
  try {
    const [{ MastraFactory }, { LocalFactorySandbox }, { LibSQLFactoryStorage }, { Mastra }, { Hono }, { serve }, monitor] =
      await Promise.all([import('@mastra/factory'), import('@mastra/factory/sandbox/local-factory-sandbox'),
        import('@mastra/libsql'), import('@mastra/core'), import('hono'), import('@hono/node-server'),
        import('@mastra/factory/session/run-audit')]);
    const orgId = 'local';
    const token = 'loopback-integration-only';
    const auth = { name: 'local-integration', authorizeUser: () => true,
      authenticateToken: async supplied => supplied === token ? { id: 'local', organizationId: orgId,
        apiKeyPermissions: ['factory:read'] } : null };
    factoryStorage = new LibSQLFactoryStorage({ url: 'file::memory:' });
    factory = new MastraFactory({ storage: factoryStorage, auth, mcp: false,
      sandbox: new LocalFactorySandbox({ root: join(dir, 'sandboxes') }) });
    const config = await factory.prepare();
    const mastra = new Mastra(config);
    assert.ok(mastra);
    await factory.finalize();
    const project = await factoryStorage.getDomain('projects').create({ orgId, userId: 'local', input: { name: 'Integration' } });
    const scope = { orgId, factoryProjectId: project.id };
    const audit = factoryStorage.getDomain('audit');
    const openRuns = factoryStorage.getDomain('open-runs');

    async function turn(ids, steps) {
      const threadId = `thread-${ids[0]}`;
      let receive;
      const session = {
        thread: { getId: () => threadId, getSetting: async () => undefined, setSetting: async () => {} },
        subscribe(listener) { receive = listener; return () => {}; },
      };
      const unsubscribe = monitor.observeSessionRunEnd(session, { audit, openRuns });
      try {
        for (const [index, kickoffId] of ids.entries()) {
          await monitor.recordSessionRunStart(session, { audit, openRuns, actorType: 'human', observedEnd: () => undefined,
            run: { kickoffId, bindingId: `binding-${kickoffId}`, role: 'triage', startedBy: 'local', ...scope,
              workItemId: `card-${index + 1}`, sessionId: `session-${ids[0]}`, threadId, branch: 'test' } });
        }
        for (const [promptTokens, completionTokens] of steps) {
          receive({ type: 'usage_update', usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens } });
        }
        receive({ type: 'agent_end', reason: 'complete' });
        await monitor.waitForSessionRunAudit(session);
      } finally { unsubscribe(); }
    }

    await turn(['measured'], [[40000, 10000]]);
    await turn(['unreported'], []);
    await turn(['shared-a', 'shared-b'], [[11, 6]]);
    const handler = config.server.apiRoutes.find(route => route.path === '/web/factory/projects/:id/audit');
    assert.ok(handler, 'Published Factory exposes the audited route');
    const app = new Hono();
    app.get(handler.path, context => handler.handler(context));
    const port = await new Promise(resolve => {
      server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, address => resolve(address.port));
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    const reader = createFactoryAuditReader({ baseUrl, projectId: project.id, token, limit: 2 });
    const unauthorized = await fetch(reader.endpoint);
    assert.equal(unauthorized.status, 401);
    await unauthorized.body?.cancel();

    const ledgerFile = join(dir, 'agentledger.sqlite');
    ledger = new LedgerStore(ledgerFile);
    ledger.setBudget(scope, '0.30');
    ledger.replaceEvidence(scope, { prices: { m: { input: '2.5', output: '10' } },
      runModels: ['measured', 'later', 'shared-a', 'shared-b'].map(kickoffId => ({ kickoffId, model: 'm' })) });
    const first = await syncFactory({ store: ledger, scope, reader });
    assert.equal(first.pages, 2);
    assert.equal(first.inserted, 4);
    assert.ok(first.checkpoint.lastBefore);
    assert.equal(ledger.snapshot(scope).estimatedKnownCostUSD, '0.200000000');
    assert.equal(ledger.snapshot(scope).sharedGroups[0].totalTokens, '17');
    assert.equal(ledger.snapshot(scope).runs.find(run => run.kickoffId === 'unreported').reason, 'unreported');
    assert.deepEqual(ledger.listAlerts(scope), []);
    ledger.close();
    ledger = new LedgerStore(ledgerFile);
    assert.deepEqual(ledger.checkpoint(scope), first.checkpoint);

    await turn(['later'], [[40000, 10000]]);
    const next = await syncFactory({ store: ledger, scope, reader });
    assert.equal(next.inserted, 1);
    assert.equal(next.duplicates, 4);
    assert.equal(ledger.snapshot(scope).estimatedKnownCostUSD, '0.400000000');
    assert.deepEqual(ledger.listAlerts(scope).map(alert => [alert.threshold, alert.complete]), [[80, false], [100, false]]);
    assert.equal((await syncFactory({ store: ledger, scope, reader })).inserted, 0);
    assert.equal(ledger.listAlerts(scope).length, 2);
  } finally {
    ledger?.close();
    if (server) await new Promise(resolve => server.close(resolve));
    await factory?.shutdown();
    await factoryStorage?.close();
    globalThis.fetch = originalFetch;
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(unexpectedRequests, []);
  }
});
