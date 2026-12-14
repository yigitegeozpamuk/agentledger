import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LedgerStore } from '../src/storage.mjs';
import { syncFactory } from '../src/sync.mjs';
import { summarizeFactory } from '../sdk/factory.mjs';

const scope = { orgId: 'org', factoryProjectId: 'project' };
const endpoint = 'https://factory.example/web/factory/projects/project/audit';
const now = '2026-12-15T12:00:00.000Z';
const clock = () => new Date(now);
const tokens = { promptTokens: 40000, completionTokens: 10000, totalTokens: 50000 };
const run = (id, occurredAt, metadata = {}) => ({
  id, action: 'factory.run.ended', occurredAt, targets: [{ type: 'work_item', id: 'card' }],
  metadata: { kickoffId: id, usage: { status: 'recorded', totals: tokens, steps: [tokens], stepCount: 1 }, ...metadata },
});
const evidence = ids => ({ prices: { m: { input: '2.5', output: '10' } }, runModels: ids.map(kickoffId => ({ kickoffId, model: 'm' })) });
const reader = (events, source = endpoint) => ({ endpoint: source, readPage: async () => ({ events }) });
function memory(t) {
  const store = new LedgerStore(':memory:', { clock });
  t.after(() => store.close());
  return store;
}

test('persists immutable rows, opaque cursor, budget policy and idempotent alerts across a restart', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ledger-persistence-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'ledger.sqlite');
  const a = run('a', '2026-12-15T11:58:00.000Z');
  const b = run('b', '2026-12-15T11:57:00.000Z');
  const pages = { endpoint, readPage: async ({ before }) => before ? { events: [b] } : { events: [a], nextCursor: 'opaque' } };
  const first = new LedgerStore(path, { clock });
  try {
    first.replaceEvidence(scope, evidence(['a', 'b']));
    first.setBudget(scope, '0.40');
    const synced = await syncFactory({ store: first, scope, reader: pages });
    assert.equal(synced.inserted, 2);
    assert.deepEqual(first.listAlerts(scope).map(alert => alert.threshold), [80, 100]);
  } finally { first.close(); }
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  const second = new LedgerStore(path, { clock });
  t.after(() => second.close());
  assert.equal(second.checkpoint(scope).lastBefore, 'opaque');
  assert.equal(second.checkpoint(scope).headId, 'a');
  assert.equal(second.snapshot(scope, { period: '2026-12' }).estimatedKnownCostUSD, '0.400000000');
  assert.equal(second.snapshot(scope).workspace.budget.limitUSD, '0.400000000');
  assert.equal(summarizeFactory(second.snapshot(scope, { bundle: true })).uniqueRuns, 2);
  const replay = await syncFactory({ store: second, scope, reader: pages });
  assert.equal(replay.inserted, 0);
  assert.equal(replay.duplicates, 2);
  assert.equal(second.listAlerts(scope).length, 2);
});

test('incremental overlap includes late arrivals and a full rescan picks up earlier backfill', async t => {
  const store = memory(t);
  const a = run('a', '2026-12-15T11:50:00.000Z');
  await syncFactory({ store, scope, reader: reader([a]) });
  const newRun = run('fresh', '2026-12-15T11:56:00.000Z');
  const lateRun = run('late', '2026-12-15T11:46:00.000Z');
  const oldRun = run('old', '2026-12-15T11:44:00.000Z');
  const fixture = { endpoint, readPage: async ({ before }) => {
    if (before === 'older') throw new Error('Should stop after the cutoff');
    return { events: [newRun, a, lateRun, oldRun], nextCursor: 'older' };
  } };
  const result = await syncFactory({ store, scope, reader: fixture });
  assert.equal(result.pages, 1);
  assert.equal(result.inserted, 2);
  assert.equal(result.checkpoint.headId, 'fresh');
  const backfill = await syncFactory({ store, scope, reader: reader([newRun, a, lateRun, oldRun]), full: true });
  assert.equal(backfill.inserted, 1);
  assert.equal(store.snapshot(scope).uniqueRuns, 4);
});

test('failure on a later page, abort, cursor loops, page limits and invalid ordering do not commit', async t => {
  const store = memory(t);
  const previous = run('previous', '2026-12-15T11:00:00.000Z');
  await syncFactory({ store, scope, reader: reader([previous]) });
  const saved = store.checkpoint(scope);
  const a = run('a', now);
  const failure = { endpoint, readPage: async ({ before }) => {
    if (before) throw new Error('Offline');
    return { events: [a], nextCursor: 'next' };
  } };
  await assert.rejects(syncFactory({ store, scope, reader: failure }), /Offline/);
  const controller = new AbortController();
  const interrupted = { endpoint, readPage: async () => { controller.abort(); return { events: [a] }; } };
  await assert.rejects(syncFactory({ store, scope, reader: interrupted, signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(syncFactory({ store, scope, reader: { endpoint, readPage: async () => ({ events: [a], nextCursor: 'same' }) } }), /repeated/);
  await assert.rejects(syncFactory({ store, scope, reader: failure, maxPages: 1 }), /checkpoint was preserved/);
  await assert.rejects(syncFactory({ store, scope, reader: reader([a, previous]), full: true, maxEvents: 1 }), /exceeded 1 events/);
  await assert.rejects(syncFactory({ store, scope, reader: reader([previous, a]) }), /newest-first/);
  assert.deepEqual(store.checkpoint(scope), saved);
  assert.equal(store.snapshot(scope).uniqueRuns, 1);
});

test('conflicting stored payloads and kickoff evidence roll back other inserts in the batch', async t => {
  const store = memory(t);
  const a = run('original', now);
  await syncFactory({ store, scope, reader: reader([a]) });
  const good = run('good', now);
  const saved = store.checkpoint(scope);
  await assert.rejects(syncFactory({ store, scope, reader: reader([good, { ...a, targets: [] }]) }), /Conflicting stored audit event/);
  const conflictingRun = run('another-id', now, { kickoffId: 'original', role: 'conflict' });
  await assert.rejects(syncFactory({ store, scope, reader: reader([good, conflictingRun]) }), /Conflicting duplicate Factory run/);
  assert.equal(store.snapshot(scope).uniqueRuns, 1);
  assert.deepEqual(store.checkpoint(scope), saved);
});

test('the same timestamp at the high-water mark cannot hide another row', async t => {
  const store = memory(t);
  const a = run('a', now);
  await syncFactory({ store, scope, reader: reader([a]), overlapMs: 0 });
  const sameTime = run('z', now);
  const paged = { endpoint, readPage: async ({ before }) => before ? { events: [sameTime] }
    : { events: [a], nextCursor: 'same-time' } };
  assert.equal((await syncFactory({ store, scope, reader: paged, overlapMs: 0 })).inserted, 1);
  assert.equal(store.snapshot(scope).uniqueRuns, 2);
});

test('binds only one origin per scope and rejects stale concurrent checkpoints and foreign scope data', async t => {
  const store = memory(t);
  const stale = store.checkpoint(scope);
  await syncFactory({ store, scope, reader: reader([]) });
  await assert.rejects(syncFactory({ store, scope, reader: reader([], 'https://different.example') }), /another Factory origin/);
  await assert.rejects(syncFactory({ store, scope, reader: reader([{ ...run('foreign', now), orgId: 'other' }]) }), /different scope/);
  assert.throws(() => store.commitSync(scope, stale, endpoint, undefined, undefined, []), /concurrently/);
  const other = { ...scope, orgId: 'other' };
  await syncFactory({ store, scope: other, reader: reader([run('foreign', now)]) });
  assert.equal(store.snapshot(scope).uniqueRuns, 0);
  assert.equal(store.snapshot(other).uniqueRuns, 1);
  assert.throws(() => store.replaceEvidence(scope, { ...evidence(['a']), sessionLinks: [
    { orgId: 'other', sessionId: 's', workItemId: 'c' },
  ] }), /different project scope/);
});

test('budgets use the UTC month, known subtotals and immutable revisions after evidence changes', async t => {
  const store = memory(t);
  store.setBudget(scope, '0.25');
  assert.equal(store.snapshot(scope).workspace.budget.complete, false);
  const current = run('current', '2026-12-01T00:00:00.000Z');
  const previous = run('past', '2026-11-30T23:59:59.999Z');
  const unknown = run('unknown', now, { usage: { status: 'unreported' } });
  await syncFactory({ store, scope, reader: reader([unknown, current, previous]) });
  assert.deepEqual(store.listAlerts(scope), []);
  store.replaceEvidence(scope, evidence(['current', 'past']));
  assert.deepEqual(store.listAlerts(scope, '2026-12').map(alert => [alert.threshold, alert.complete]), [[80, false]]);
  assert.equal(store.snapshot(scope, { period: '2026-11' }).uniqueRuns, 1);
  assert.equal(store.snapshot(scope, { period: '2026-12' }).uniqueRuns, 2);
  assert.equal(store.setBudget(scope, '0.25').revision, 1);
  assert.equal(store.listAlerts(scope).length, 1);
  assert.equal(store.setBudget(scope, '0.20').revision, 2);
  assert.equal(store.listAlerts(scope).length, 3);
  assert.throws(() => store.setBudget(scope, '0'), /greater than zero/);
});

test('rejects unknown schema versions and unrelated SQLite files without replacing them', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ledger-schema-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, query] of [['future', 'PRAGMA user_version=9'], ['foreign', 'CREATE TABLE unrelated (id INTEGER); PRAGMA user_version=1']]) {
    const path = join(dir, name);
    const db = new DatabaseSync(path);
    db.exec(query);
    db.close();
    assert.throws(() => new LedgerStore(path), /Unsupported AgentLedger database schema/);
  }
});
