import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { collectFactoryAudit, summarizeFactory } from '../sdk/index.mjs';
import { createFactoryAuditReader } from '../src/factory-client.mjs';
import { projectEvidence, projectScope } from '../src/project-data.mjs';

try {
  const { values } = parseArgs({ options: { 'base-url': { type: 'string' }, config: { type: 'string' } } });
  if (!values['base-url'] || !values.config) {
    throw new Error('Usage: node examples/factory-export.mjs --base-url <factory-origin> --config <config.json>');
  }
  const config = JSON.parse(await readFile(values.config, 'utf8'));
  const scope = projectScope(config.scope);
  const evidence = projectEvidence(config, scope);
  const reader = createFactoryAuditReader({ baseUrl: values['base-url'], projectId: scope.factoryProjectId,
    token: process.env.AGENTLEDGER_FACTORY_TOKEN });
  const { events } = await collectFactoryAudit(reader.readPage);
  const input = { ...evidence, events, scope };
  summarizeFactory(input);
  process.stdout.write(`${JSON.stringify(input, null, 2)}\n`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
