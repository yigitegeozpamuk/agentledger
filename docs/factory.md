# Mastra Factory integration

## Upstream schema

The adapter was verified against [Mastra commit `a42adf00811d8cee344a035da1c1f2af4cb25fff`](https://github.com/mastra-ai/mastra/commit/a42adf00811d8cee344a035da1c1f2af4cb25fff). Four parts of the upstream contract determine attribution.

- Only `factory.run.ended` contributes a completed run. The writer emits a `work_item` target, plus `kickoffId`, `sessionId`, `threadId`, and `role` in metadata. The retained open-run record has no historical model identity. [Run audit writer](https://github.com/mastra-ai/mastra/blob/a42adf00811d8cee344a035da1c1f2af4cb25fff/mastracode/factory/src/session/run-audit.ts), [open-run schema](https://github.com/mastra-ai/mastra/blob/a42adf00811d8cee344a035da1c1f2af4cb25fff/mastracode/factory/src/storage/domains/open-runs/base.ts)
- `metadata.usage` is `unreported` or `recorded`. Recorded usage carries cumulative token totals, a step count, and a bounded list of steps. `stepsTruncated` means the list is shorter than the full run. `sharedWithKickoffIds` identifies a turn whose usage is repeated across several run records. [Usage writer](https://github.com/mastra-ai/mastra/blob/a42adf00811d8cee344a035da1c1f2af4cb25fff/mastracode/factory/src/session/run-audit.ts#L43-L109)
- Persisted rows include `orgId` and `factoryProjectId`. The official web audit page omits tenancy and serializes the timestamp. Supply the actual organization/project scope when importing wire rows. [Stored row](https://github.com/mastra-ai/mastra/blob/a42adf00811d8cee344a035da1c1f2af4cb25fff/packages/_internals/factory-contract/src/audit/event.ts), [wire schema](https://github.com/mastra-ai/mastra/blob/a42adf00811d8cee344a035da1c1f2af4cb25fff/packages/_internals/factory-contract/src/audit/wire.ts)
- `GET /web/factory/projects/{id}/audit` takes `actions`, `limit`, and `before` for this workflow. The next page uses the preceding response’s `nextCursor` as `before`. [Official audit client](https://github.com/mastra-ai/mastra/blob/a42adf00811d8cee344a035da1c1f2af4cb25fff/mastracode/factory-ui/src/ui/domains/factory/services/audit.ts)

## Export an input document

Create a configuration file using the actual Factory identifiers. For each priceable kickoff, use run-time model evidence from your instrumentation or provider records. A verified model record for a one-model run can use the model ID as the rate key. Use a separate `priceKey` for a deployment variant or a historical tariff. Omit the model evidence for a run that could have switched models or whose model is uncertain. Use separate normalized records if your instrumentation can independently attribute usage to each model call.

```json
{
  "scope": { "orgId": "org-your-id", "factoryProjectId": "factory-your-id" },
  "prices": {
    "contract-example": { "input": "2.500", "output": "10.000" }
  },
  "runModels": [
    { "kickoffId": "kickoff-from-audit", "model": "provider/model", "priceKey": "contract-example" }
  ],
  "workItems": [
    { "id": "card-from-audit", "externalSource": { "url": "https://github.com/example/repo/issues/42" } }
  ]
}
```

These rates are illustrative. Supply your actual rates in USD per million tokens, with up to 18 whole digits and three fractional places. If model and rate evidence is unavailable, an empty `prices` object is valid and produces a token and coverage report.

The HTTP audit route requires an authenticated organization context. Set `AGENTLEDGER_FACTORY_TOKEN` to a read token accepted by your own Factory. For installations without audit HTTP access, use authorized storage rows. The exporter follows the audit route’s cursor, preserves raw events in the input bundle, and writes JSON to stdout after validation. Run it from the AgentLedger project root.

```sh
node examples/factory-export.mjs --base-url https://factory.example.org \
  --config factory-config.json > factory-input.json
node src/cli.mjs factory-input.json > factory-report.json
```

Upload `factory-input.json` to the dashboard. Treat the input and report as operational data because event rows may contain identifiers and metadata. The exporter follows the authorized view available to the supplied credential. For storage exports, use decoded camel-case `AuditEventRow` objects. For browser API exports, provide `scope` and retain `nextCursor` when an export only spans one page. Pass every relevant page to `collectFactoryAudit` for an exhausted audit query. A report’s coverage measures the imported rows and cannot see audit events excluded by a query or the requester’s access.

The [SQLite workspace guide](workspace.md) describes incremental collection, execution-time model and tariff evidence, project budgets, and the optional host-managed card example.

## Attribution and pricing rules

| Condition | Report behavior |
| --- | --- |
| One `work_item` target | Assign the run to that card. Canonical GitHub, GitLab, and Linear issue URLs in the optional work-item inventory can group multiple cards. Other cards use `card:<id>`. |
| Missing card target | Use an optional `sessionLinks` entry with `sessionId` and the verified event-time `workItemId`. Ambiguous targets and unresolved sessions stay unattributed. |
| Repeated event or kickoff | One contribution for equivalent accounting evidence. A contradictory row ID or kickoff fails the report. When kickoff metadata is absent, use the audit row ID. |
| Recorded usage | Use the run’s totals once. The retained steps must agree with the totals or form a valid prefix of a truncated list. A total-only record contributes its reported token total and remains unpriced. Missing or invalid directional data never becomes a zero estimate. |
| No model evidence or rate | Keep the run and its known tokens. The reasons distinguish missing model identity from a missing rate. |
| Reasoning or cache token detail | Require a documented flat rate covering the provider’s directional totals before pricing. Set `tokenPolicy` to `flat` only when that condition is verified. Other specialized tariffs remain unpriced. |
| Shared turn | Exclude its member runs from allocated tokens and cost. Show the reported pooled total once, when recoverable, and retain the referenced kickoff IDs even if a member is absent. |

Organization and Factory project scope all joins. Import one Factory deployment per input to avoid collisions between separate installations. A card target takes precedence over a later or historical session association. An unattributed run may still be priced and contribute to the global subtotal.

Costs use integer nano-USD, serialized as decimal strings. The estimate uses directional token tariffs and excludes charges such as tools, hosting, discounts, taxes, and unsupported provider-specific rates. `complete` means the imported Factory report has no unpriced runs and carries no continuation cursor. For assignment coverage, check `unattributedRuns` and the shared groups. A zero estimate with priced runs is distinct from a subtotal with zero priced runs. Per-run Factory costs are `null` when unavailable. The dashboard shows an em dash where it has no price or reported token total to display.

The release audit exercised `@mastra/factory@0.34.0` with LibSQL, the published run-audit observer, and the authenticated paginated HTTP route on loopback. A controlled local provider supplied test identity. The Mastra/Ollama example independently emitted normalized usage from real local model calls. Hosted tenancy and reconciliation with provider invoices remain unverified.
