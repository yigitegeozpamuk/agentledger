import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyze, collectFactoryAudit, FACTORY_RUN_ENDED, summarizeFactory } from '../sdk/index.mjs';

const scope = { orgId: 'org-a', factoryProjectId: 'factory-a' };
const rate = { input: '2.500', output: '10.000' };
const prices = { 'provider/model': rate };
const github = 'https://github.com/acme/app/issues/42';
const workItems = [{ id: 'card-a', externalSource: { url: github } }];
const event = (id, opts = {}) => {
  const { card = 'card-a', totals = { promptTokens: 40000, completionTokens: 10000, totalTokens: 50000 } } = opts;
  return {
    id: `audit-${id}`, action: FACTORY_RUN_ENDED, actorId: `agent:thread-${id}`, actorType: 'agent',
    targets: card === null ? [] : [{ type: 'work_item', id: card }], occurredAt: '2026-01-01T00:00:00.000Z',
    metadata: {
      kickoffId: id, sessionId: `session-${id}`, threadId: `thread-${id}`, role: opts.role ?? 'triage',
      usage: { status: 'recorded', stepCount: 1, totals, steps: [totals], ...opts.usage },
    },
    ...opts.row,
  };
};
const model = (kickoffId, extra) => ({ kickoffId, model: 'provider/model', ...extra });
const report = (events, options) => summarizeFactory({
  scope, prices, workItems, events, runModels: events.flatMap(row => row.metadata?.kickoffId ? [model(row.metadata.kickoffId)] : []),
  ...options,
});

const reasonOf = (usage, opts) => report([event('a', { usage })], opts).unknownRuns[0].reason;

test('rolls up multiple roles and sessions against the same external issue', () => {
  const a = event('a');
  const b = event('b', { role: 'review', card: 'second-card' });
  const result = report([b, a], { workItems: [
    ...workItems, { id: 'second-card', externalSource: { url: 'https://github.com/ACME/App/issues/42#comment-2' } },
  ] });
  assert.equal(result.estimatedKnownCostUSD, '0.400000000');
  assert.deepEqual(result.issues, [{
    orgId: 'org-a', project: 'factory-a', issue: github, runs: 2, pricedRuns: 2, complete: true,
    reportedInputTokens: '80000', reportedOutputTokens: '20000', reportedTotalTokens: '100000', runsWithTotals: 2, estimatedKnownCostUSD: '0.400000000', unknownReasons: {},
  }]);
  assert.deepEqual(result.runs.map(run => [run.role, run.sessionId]), [['triage', 'session-a'], ['review', 'session-b']]);
});

test('preserves work-item identity for unsupported issue URLs and pull requests', () => {
  const result = report([event('a')], { workItems: [{ id: 'card-a', externalSource: { url: 'https://github.com/acme/app/pull/42' } }] });
  assert.equal(result.issues[0].issue, 'card:card-a');
});

test('separates matching ids across tenants and Factory projects', () => {
  const result = report([
    event('x'),
    event('x', { row: { orgId: 'org-b', factoryProjectId: 'factory-a' } }),
    event('x', { row: { id: 'audit-third', orgId: 'org-a', factoryProjectId: 'factory-b' } }),
  ]);
  assert.equal(result.uniqueRuns, 3);
  assert.equal(result.issues.length, 3);
  assert.equal(result.estimatedKnownCostUSD, '0.200000000');
  assert.equal(result.issues.find(item => item.orgId === 'org-b').issue, 'card:card-a');
});

test('requires a provided scope for wire events and accepts scoped storage rows', () => {
  assert.throws(() => summarizeFactory({ prices, events: [event('a')] }), /orgId/);
  const full = { ...event('a'), ...scope, occurredAt: new Date() };
  const result = summarizeFactory({ events: [full], prices, runModels: [{ ...model('a'), ...scope }] });
  assert.equal(result.runs[0].project, 'factory-a');
  assert.equal(result.runs[0].issue, 'card:card-a');
});

test('uses a scoped explicit session binding only when a direct card target is absent', () => {
  const a = event('a', { card: null });
  const b = event('b', { card: 'card-b' });
  const c = event('c', { row: { targets: [{ type: 'work_item', id: 'card-a' }, { type: 'work_item', id: 'card-b' }] } });
  const result = report([a, b, c], { sessionLinks: ['a', 'b', 'c'].map(key => ({ sessionId: `session-${key}`, workItemId: 'card-a' })) });
  assert.deepEqual(result.runs.map(run => run.issue), [github, 'card:card-b', null]);
  assert.equal(result.unattributedRuns, 1);
  assert.equal(result.estimatedKnownCostUSD, '0.600000000');
});

test('rejects conflicting model, card, and session evidence', () => {
  const a = event('a');
  assert.throws(() => report([a], { runModels: [model('a'), model('a', { model: 'other' })] }), /Conflicting runModels/);
  assert.throws(() => report([a], { workItems: [...workItems, { id: 'card-a' }] }), /Conflicting workItems/);
  assert.throws(() => report([a], { sessionLinks: [
    { sessionId: 's', workItemId: 'a' }, { sessionId: 's', workItemId: 'b' },
  ] }), /Conflicting sessionLinks/);
});

test('deduplicates replayed rows and stable kickoff ids without rounding or counting non-run events', () => {
  const a = event('a');
  const b = { ...a, id: 'audit-0', metadata: { ...a.metadata, reason: 'alternate presentation' } };
  const mixed = [a, b, a, { ...a, action: 'factory.run.started' }];
  const result = report(mixed);
  assert.equal(result.estimatedKnownCostUSD, '0.200000000');
  assert.equal(result.uniqueRuns, 1);
  assert.equal(result.duplicateRuns, 2);
  assert.equal(result.ignoredEvents, 1);
  assert.equal(result.runs[0].auditEventId, 'audit-0');
  assert.deepEqual(result, report([...mixed].reverse()));
});

test('conflicting row ids and kickoff duplicates fail closed', () => {
  const a = event('a');
  assert.throws(() => report([a, event('b', { row: { id: a.id } })]), /Conflicting audit event/);
  const revised = event('a', { row: { id: 'another-row' }, totals: { promptTokens: 1, completionTokens: 0 } });
  assert.throws(() => report([a, revised]), /Conflicting duplicate Factory run/);
});

test('keeps bounded-away metadata and unreported usage as unknown', () => {
  const truncated = event('a', { row: { metadata: { truncated: true } } });
  const result = report([truncated, truncated]);
  assert.equal(result.duplicateRuns, 1);
  assert.equal(result.runs[0].runId, 'audit:audit-a');
  assert.equal(result.runs[0].issue, github);
  assert.equal(result.runs[0].estimatedCostUSD, null);
  assert.equal(reasonOf({ status: 'unreported' }), 'unreported');
  const totalOnly = report([event('b', { totals: { totalTokens: 35 } })]);
  assert.equal(totalOnly.runs[0].reason, 'unreported');
  assert.equal(totalOnly.runs[0].totalTokens, '35');
  assert.equal(totalOnly.issues[0].reportedTotalTokens, '35');
});

test('reports invalid token counts, inconsistent totals, and partially measured steps', () => {
  assert.equal(reasonOf({ totals: { promptTokens: -1, completionTokens: 1 } }), 'invalid_usage');
  assert.equal(reasonOf({ totals: { promptTokens: 2 ** 53, completionTokens: 1 } }), 'invalid_usage');
  assert.equal(reasonOf({ totals: { promptTokens: 5, completionTokens: 1, totalTokens: 12 } }), 'invalid_usage');
  assert.equal(reasonOf({ stepCount: 2, totals: { promptTokens: 3, completionTokens: 1 },
    steps: [{ promptTokens: 2 }, { promptTokens: 1, completionTokens: 1 }] }), 'unreported');
});

test('rejects intact step totals and truncated prefixes that contradict stated usage', () => {
  const incorrect = { promptTokens: 900, completionTokens: 100, totalTokens: 1000 };
  const retained = { promptTokens: 9, completionTokens: 1, totalTokens: 10 };
  assert.equal(reasonOf({ totals: incorrect, steps: [retained] }), 'invalid_usage');
  assert.equal(reasonOf({ stepCount: 3, stepsTruncated: 1, totals: incorrect, steps: [retained] }), 'invalid_usage');
  assert.equal(reasonOf({ stepCount: 2, stepsTruncated: 1, totals: retained, steps: [incorrect] }), 'invalid_usage');
  assert.equal(reasonOf({ totals: retained, steps: [{ ...retained, cachedInputTokens: 1 }] }), 'invalid_usage');
});

test('rejects duplicated kickoff evidence with conflicting cache token counts', () => {
  const a = event('a', { totals: { promptTokens: 10, completionTokens: 5, cachedInputTokens: 1 } });
  const b = event('a', { row: { id: 'alternate-audit-id' },
    totals: { promptTokens: 10, completionTokens: 5, cachedInputTokens: 2 } });
  assert.throws(() => report([a, b]), /Conflicting duplicate Factory run/);
});

test('prices run totals once even if the bounded list keeps only early steps', () => {
  const a = event('a', { usage: { stepCount: 200, stepsTruncated: 199, steps: [{ promptTokens: 1, completionTokens: 2 }] } });
  assert.equal(report([a]).estimatedKnownCostUSD, '0.200000000');
});

test('requires observed model evidence and an effective price key, and preserves zero fees', () => {
  const a = event('a');
  assert.equal(report([a], { runModels: [] }).runs[0].reason, 'unknown_model');
  const versioned = { runModels: [model('a', { priceKey: '2026/contract' })] };
  assert.equal(report([a], versioned).runs[0].reason, 'unknown_model_price');
  const zero = report([a], { ...versioned, prices: { '2026/contract': { input: '0', output: '0' } } });
  assert.equal(zero.runs[0].estimatedCostUSD, '0.000000000');
  assert.equal(zero.runs[0].priceKey, '2026/contract');
  assert.equal(zero.complete, true);
});

test('requires an explicitly verified flat tariff for special tokens', () => {
  const a = event('a', { totals: { promptTokens: 4, completionTokens: 2, cachedInputTokens: 1, reasoningTokens: 1 } });
  assert.equal(report([a]).runs[0].reason, 'unsupported_token_pricing');
  assert.equal(report([a]).issues[0].reportedInputTokens, '4');
  assert.equal(report([a], { prices: { 'provider/model': { ...rate, tokenPolicy: 'flat' } } }).estimatedKnownCostUSD, '0.000030000');
});

test('keeps shared turn usage once and excludes all members from pricing including unmarked peers', () => {
  const a = event('a', { usage: { sharedWithKickoffIds: ['b', 'b'] } });
  const result = report([a, event('b'), event('c', { card: 'other' })]);
  assert.equal(result.estimatedKnownCostUSD, '0.200000000');
  assert.deepEqual(result.sharedGroups, [{ ...{ orgId: 'org-a', project: 'factory-a' },
    kickoffIds: ['a', 'b'], observedRuns: 2, inputTokens: 40000, outputTokens: 10000, totalTokens: '50000' }]);
  assert.deepEqual(result.unknownRuns.map(run => run.reason), ['unsplittable', 'unsplittable']);
  assert.equal(result.issues.find(issue => issue.issue === github).reportedInputTokens, '0');
});

test('retains shared group memberships for incomplete exports and withholds conflicting pooled amounts', () => {
  const a = event('a', { usage: { sharedWithKickoffIds: ['b'] } });
  const b = event('b', { totals: { promptTokens: 1, completionTokens: 0 }, usage: { sharedWithKickoffIds: ['a', 'c'] } });
  assert.deepEqual(report([a]).sharedGroups[0].kickoffIds, ['a', 'b']);
  const group = report([a, b]).sharedGroups[0];
  assert.equal(group.observedRuns, 2);
  assert.deepEqual(group.kickoffIds, ['a', 'b', 'c']);
  assert.equal(group.inputTokens, null);
  assert.equal(group.outputTokens, null);
});

test('does not treat a page with a continuation cursor as globally complete', () => {
  const result = report([event('a')], { nextCursor: 'another-page' });
  assert.equal(result.hasMoreAuditEvents, true);
  assert.equal(result.complete, false);
  assert.equal(result.issues[0].pricedRuns, 1);
});

test('collects auditable pages by the before cursor and rejects loops, overflow, and abort', async () => {
  const seen = [];
  const first = event('a');
  const second = event('b');
  const pages = await collectFactoryAudit(({ before }) => {
    seen.push(before);
    return before ? { events: [second] } : { events: [first], nextCursor: 'next' };
  });
  assert.deepEqual(seen, [undefined, 'next']);
  assert.deepEqual(pages, { events: [first, second] });
  await assert.rejects(collectFactoryAudit(() => ({ events: [], nextCursor: 'loop' })), /repeated a cursor/);
  await assert.rejects(collectFactoryAudit(() => ({ events: [], nextCursor: 'next' }), { maxPages: 1 }), /exceeded 1 page/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(collectFactoryAudit(() => assert.fail('loader called'), { signal: controller.signal }), { name: 'AbortError' });
});

test('dispatches both formats and rejects ambiguous or invalid JSON documents', async () => {
  const factory = JSON.parse(await readFile(new URL('../examples/factory-demo.json', import.meta.url), 'utf8'));
  const normalized = JSON.parse(await readFile(new URL('../examples/demo.json', import.meta.url), 'utf8'));
  assert.equal(analyze(factory).estimatedKnownCostUSD, '4.095000000');
  assert.equal(analyze(normalized).estimatedKnownCostUSD, '1.150000000');
  assert.throws(() => analyze({ events: [], runs: [] }), /exactly one/);
  assert.throws(() => analyze({ scope, prices, events: [{ ...event('a'), targets: {} }] }), /targets/);
});

test('attributes verified session model and tariff windows at historical run time', () => {
  const a = event('old');
  a.occurredAt = '2026-01-03T00:00:00.000Z';
  a.metadata.startedAt = Date.parse('2026-01-02T00:00:00.000Z');
  const result = report([a], { runModels: [], prices: { contract: { input: '1', output: '2' } },
    modelHistory: [{ sessionId: 'session-old', model: 'm', effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveUntil: '2026-02-01T00:00:00.000Z', source: 'verified session record' }],
    priceHistory: [{ model: 'm', priceKey: 'contract', effectiveFrom: '2026-01-01T00:00:00.000Z',
      effectiveUntil: '2026-02-01T00:00:00.000Z', source: '2026 quote' }],
  });
  assert.equal(result.estimatedKnownCostUSD, '0.060000000');
  assert.equal(result.runs[0].modelEvidence, 'session_history');
  assert.equal(result.runs[0].priceEvidence, 'history');
  assert.equal(result.runs[0].priceSource, '2026 quote');
  const noDatedPrice = report([a], { runModels: [], prices: { m: { input: '1', output: '2' } },
    modelHistory: [{ sessionId: 'session-old', model: 'm', effectiveFrom: '2026-01-01T00:00:00.000Z' }] });
  assert.equal(noDatedPrice.runs[0].reason, 'historical_price_unavailable');
});

test('does not use a present-day rate for gaps, unverified timestamps or a rate boundary', () => {
  const a = event('a');
  a.occurredAt = '2026-02-01T00:00:00.000Z';
  a.metadata.startedAt = Date.parse('2026-01-31T23:59:59.999Z');
  const evidence = { priceHistory: [{ model: 'provider/model', priceKey: 'jan', effectiveFrom: '2026-01-01T00:00:00Z',
    effectiveUntil: '2026-02-01T00:00:00Z' }] };
  assert.equal(report([a], evidence).runs[0].reason, 'historical_price_unavailable');
  const explicit = report([a], { ...evidence, runModels: [model('a', { priceKey: 'provider/model', source: 'verified invoice line' })] });
  assert.equal(explicit.runs[0].estimatedCostUSD, '0.200000000');
  assert.equal(explicit.runs[0].priceEvidence, 'explicit');
  assert.equal(explicit.runs[0].modelSource, 'verified invoice line');
  delete a.metadata.startedAt;
  assert.equal(report([a], evidence).runs[0].reason, 'historical_price_unavailable');
});

test('rejects overlapping histories and preserves shared usage across period and card filters', () => {
  const a = event('a', { usage: { sharedWithKickoffIds: ['b'] } });
  const b = event('b', { card: 'second-card' });
  b.occurredAt = '2026-02-01T00:00:00.000Z';
  const rates = [{ model: 'provider/model', priceKey: 'jan', effectiveFrom: '2026-01-01T00:00:00Z' },
    { model: 'provider/model', priceKey: 'feb', effectiveFrom: '2026-02-01T00:00:00Z' }];
  assert.throws(() => report([a], { priceHistory: rates }), /Overlapping/);
  assert.throws(() => report([a], { priceHistory: [{ ...rates[0], effectiveFrom: '2026-02-31T00:00:00Z' }] }), /invalid UTC interval/);
  const result = report([a, b], { period: '2026-02', workItemId: 'second-card' });
  assert.equal(result.uniqueRuns, 1);
  assert.equal(result.runs[0].reason, 'unsplittable');
  assert.equal(result.sharedGroups[0].observedRuns, 2);
});
