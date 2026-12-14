import { summarizeFactory } from '../sdk/factory.mjs';
import { identifier, record } from '../sdk/value.mjs';

const evidenceFields = ['prices', 'workItems', 'sessionLinks', 'runModels', 'modelHistory', 'priceHistory'];

export function projectScope(value) {
  const scope = record(value, 'scope');
  return {
    orgId: identifier(scope.orgId, 'scope.orgId'),
    factoryProjectId: identifier(scope.factoryProjectId, 'scope.factoryProjectId'),
  };
}

export function projectEvidence(config, scope) {
  const evidence = { prices: {} };
  for (const key of evidenceFields) {
    if (!Object.hasOwn(config, key)) continue;
    if (key !== 'prices') {
      if (!Array.isArray(config[key])) throw new TypeError(`${key} must be an array`);
      for (const row of config[key]) {
        record(row, `${key} entry`);
        if ((row.orgId !== undefined && row.orgId !== scope.orgId) ||
            (row.factoryProjectId !== undefined && row.factoryProjectId !== scope.factoryProjectId)) {
          throw new Error(`${key} entry has a different project scope`);
        }
      }
    }
    evidence[key] = config[key];
  }
  summarizeFactory({ ...evidence, scope, events: [] });
  return evidence;
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
