# @agentledger/sdk

Calculate estimated issue-level model costs from Mastra Factory audit events or normalized run records. This package provides ESM JavaScript, TypeScript declarations, and zero runtime dependencies. It runs in Node.js 22+ and modern browsers with ES modules and `BigInt`.

Pack the SDK locally with `npm pack ./sdk` from the AgentLedger project, then install the resulting archive in your project.

```ts
import { summarize, type Report } from '@agentledger/sdk';

const report: Report = summarize({
  prices: { 'provider/example': { input: '2.500', output: '10.000' } },
  runs: [{
    project: 'acme/repo',
    issue: '42',
    runId: 'triage-42',
    model: 'provider/example',
    usageStatus: 'reported',
    inputTokens: 40_000,
    outputTokens: 10_000,
  }],
});
// report.estimatedKnownCostUSD === '0.200000000'
```

```ts
import {
  collectFactoryAudit,
  summarizeFactory,
  type FactoryAuditPage,
  type FactoryInput,
} from '@agentledger/sdk';

export async function collectReport(
  readAuditPage: (before?: string, signal?: AbortSignal) => Promise<FactoryAuditPage>,
  evidence: Omit<FactoryInput, 'events' | 'nextCursor'>,
) {
  const { events } = await collectFactoryAudit(({ before, signal }) => readAuditPage(before, signal));
  return summarizeFactory({ ...evidence, events });
}
```

| Export | Purpose |
| --- | --- |
| `summarize` | Validate normalized runs, deduplicate, and estimate costs by project and issue. |
| `summarizeFactory` | Attribute audited Factory run ends by organization, project, and issue or card. Return run details, shared groups, and coverage. |
| `analyze` | Validate a parsed JSON document with either `runs` or `events` and dispatch to the matching engine. |
| `collectFactoryAudit` | Walk `before` cursors using a caller-supplied page loader. Refuse cursor loops and exports beyond `maxPages` (default 1,000). Supports an `AbortSignal`. |
| `FACTORY_RUN_ENDED` | The audit action to request when retrieving completed runs. |

Prices are nonnegative decimal strings with up to 18 whole digits and three fractional places. Token counts are nonnegative safe integers. Currency values and aggregate token counts are strings for exact JSON serialization. For Factory input, use verified per-kickoff model evidence and supply scope for wire events. A cost subtotal with no priced runs has zero known dollars, while those runs’ individual costs are unknown. Both the priced run count and exception reasons are available in the report.

Factory inputs optionally take UTC `period` and `workItemId` filters. Shared groups are resolved before filtering. Model and price histories use verified UTC intervals to establish evidence for the entire run. An explicit kickoff model and approved tariff key can identify a run whose historical interval is otherwise unavailable. The SDK has no storage or credentials.

The SDK is licensed under the [MIT License](LICENSE).
