import { summarize } from './ledger.mjs';
import { summarizeFactory } from './factory.mjs';
import { record } from './value.mjs';

export { summarize, summarizeFactory };
export { FACTORY_RUN_ENDED, collectFactoryAudit } from './factory.mjs';

export function analyze(value) {
  const input = record(value, 'input');
  const hasRuns = Object.hasOwn(input, 'runs');
  const hasEvents = Object.hasOwn(input, 'events');
  if (hasRuns === hasEvents) throw new TypeError('Input must include exactly one of runs or events');
  return hasEvents ? summarizeFactory(input) : summarize(input);
}
