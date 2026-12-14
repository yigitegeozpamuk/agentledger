import { analyze, collectFactoryAudit, FACTORY_RUN_ENDED, summarize, summarizeFactory } from '../sdk/index.mjs';
import type { FactoryAuditEvent, FactoryInput, FactoryReport, NormalizedInput, Report } from '../sdk/index.mjs';

const legacy: NormalizedInput = { prices: { m: { input: '0.001', output: '0' } }, runs: [
  { project: 'demo', runId: 'legacy', model: 'm', usageStatus: 'reported', inputTokens: 1, outputTokens: 0 },
] };
const normalized: Report = summarize(legacy);
const event: FactoryAuditEvent = {
  action: FACTORY_RUN_ENDED, id: 'an-event', targets: [{ type: 'work_item', id: 'card' }],
  metadata: { kickoffId: 'a-run', usage: { status: 'unreported' } },
};
const native: FactoryInput = { scope: { orgId: 'org', factoryProjectId: 'project' }, prices: {}, events: [event] };
const factory: FactoryReport = summarizeFactory(native);
const viaAnalyze: FactoryReport = analyze(native);
const fromUnknown = analyze(JSON.parse('{"runs":[],"prices":{}}') as unknown);
if ('source' in fromUnknown) fromUnknown.sharedGroups satisfies FactoryReport['sharedGroups'];
const page = await collectFactoryAudit(({ before }) => ({ events: before ? [] : [event] }));
page.events satisfies FactoryAuditEvent[];
// @ts-expect-error Prices in this SDK are exact decimal strings.
const broken: NormalizedInput = { runs: [], prices: { m: { input: 1, output: '0' } } };
export { normalized, factory, viaAnalyze, broken };
