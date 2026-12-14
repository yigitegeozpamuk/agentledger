import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { LedgerStore } from '../src/storage.mjs';
import { syncFactory } from '../src/sync.mjs';

const { values } = parseArgs({ options: {
  db: { type: 'string', default: ':memory:' }, bundle: { type: 'boolean' },
} });
const sample = JSON.parse(await readFile(new URL('./factory-demo.json', import.meta.url), 'utf8'));
const scope = sample.scope;
const period = sample.events[0].occurredAt.slice(0, 7);
const store = new LedgerStore(values.db, { clock: () => new Date(`${period}-15T00:00:00.000Z`) });
try {
  store.replaceEvidence(scope, sample);
  store.setBudget(scope, '4.000000000');
  await syncFactory({ store, scope, reader: { endpoint: 'synthetic-demo', readPage: async () => ({
    events: [...sample.events].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
  }) } });
  console.log(JSON.stringify(store.snapshot(scope, { period, bundle: values.bundle }), null, 2));
} finally {
  store.close();
}
