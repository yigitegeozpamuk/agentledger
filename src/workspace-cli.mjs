import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createFactoryAuditReader } from './factory-client.mjs';
import { projectScope } from './project-data.mjs';
import { LedgerStore } from './storage.mjs';
import { syncFactory } from './sync.mjs';

const usage = `Usage: npm run ledger -- <command> --db <sqlite-file> --config <project.json> [options]

  evidence                        Replace the project's attribution evidence.
  sync --base-url <origin>          Pull Factory audit rows into SQLite.
       [--full] [--overlap-minutes 5] [--max-pages 1000] [--max-events 100000] [--retries 3]
  report [--month YYYY-MM] [--bundle]
                                   Print a report or browser-importable input.
  budget --limit <USD> [--warn-at 80]
                                   Set the project’s UTC-month budget.
  alerts [--month YYYY-MM]          List persisted budget alerts.

Use AGENTLEDGER_FACTORY_TOKEN for sync. Commands emit JSON on stdout.`;

const common = { db: { type: 'string' }, config: { type: 'string' } };
const month = { month: { type: 'string' } };
const options = {
  evidence: {},
  sync: {
    'base-url': { type: 'string' }, full: { type: 'boolean' }, 'overlap-minutes': { type: 'string' },
    'max-pages': { type: 'string' }, 'max-events': { type: 'string' }, retries: { type: 'string' },
  },
  report: { ...month, bundle: { type: 'boolean' } },
  budget: { limit: { type: 'string' }, 'warn-at': { type: 'string' } },
  alerts: month,
};

function integer(value, fallback, option) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new TypeError(`${option} must be an integer`);
  return Number(value);
}

let store;
const controller = new AbortController();
const interrupt = () => controller.abort(new Error('Interrupted'));
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
try {
  const [command, ...args] = process.argv.slice(2);
  if (command === undefined || command === '--help') {
    console.log(usage);
  } else {
    if (!Object.hasOwn(options, command)) throw new Error(usage);
    const { values } = parseArgs({ args, options: { ...common, ...options[command] } });
    if (!values.db || !values.config) throw new Error('--db and --config are required');
    const config = JSON.parse(await readFile(values.config, 'utf8'));
    const scope = projectScope(config.scope);
    store = new LedgerStore(values.db);
    let result;
    switch (command) {
      case 'evidence':
        store.replaceEvidence(scope, config);
        result = { scope, evidenceUpdated: true };
        break;
      case 'sync': {
        const reader = createFactoryAuditReader({ baseUrl: values['base-url'], projectId: scope.factoryProjectId,
          token: process.env.AGENTLEDGER_FACTORY_TOKEN, retries: integer(values.retries, 3, '--retries') });
        result = await syncFactory({ store, scope, reader, full: values.full,
          overlapMs: integer(values['overlap-minutes'], 5, '--overlap-minutes') * 60_000,
          maxPages: integer(values['max-pages'], 1000, '--max-pages'),
          maxEvents: integer(values['max-events'], 100_000, '--max-events'), signal: controller.signal });
        break;
      }
      case 'report':
        result = store.snapshot(scope, { period: values.month, bundle: values.bundle });
        break;
      case 'budget':
        result = store.setBudget(scope, values.limit, integer(values['warn-at'], 80, '--warn-at'));
        break;
      case 'alerts':
        result = store.listAlerts(scope, values.month);
        break;
    }
    console.log(JSON.stringify(result, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = controller.signal.aborted ? 130 : 1;
} finally {
  store?.close();
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
}
