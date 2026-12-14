import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFactoryCardCost } from '../examples/factory-card-panel.mjs';

const input = JSON.parse(await readFile(new URL('../examples/factory-demo.json', import.meta.url), 'utf8'));
const access = { ...input.scope, workItemId: 'issue-1049', viewer: { id: 'fixture' } };

test('card embedding checks viewer access before loading and exposes only card totals', async () => {
  assert.equal(await readFactoryCardCost(access, { canReadCard: async () => false, loadProjectInput: () => assert.fail() }), null);
  const card = await readFactoryCardCost(access, { canReadCard: async (viewer, scopedCard) =>
    viewer.id === 'fixture' && scopedCard.factoryProjectId === input.scope.factoryProjectId,
  loadProjectInput: async () => ({ ...input, workspace: { syncedAt: '2026-01-15T00:00:00.000Z' } }) });
  assert.deepEqual(card, { estimatedKnownCostUSD: '2.075000000', pricedRuns: 3, runs: 3, complete: true,
    syncedAt: '2026-01-15T00:00:00.000Z' });
  await assert.rejects(readFactoryCardCost(access, { canReadCard: async () => true,
    loadProjectInput: async () => ({ ...input, scope: { ...input.scope, orgId: 'other' } }) }), /requested Factory project/);
});
