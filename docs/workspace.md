# SQLite workspace and incremental Factory sync

Use Node.js 22.13 or later. The workspace uses the built-in SQLite module. The browser and the standalone TypeScript SDK continue to work with JSON without a database. [Node.js SQLite API](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html)

## Configure a project

Save a `project.json` with the actual organization and Factory project IDs. Include the evidence fields you already have. This example uses illustrative identities and tariffs.

```json
{
  "scope": { "orgId": "org-your-id", "factoryProjectId": "factory-your-id" },
  "prices": {
    "contract-q4": { "input": "2.500", "output": "10.000" }
  },
  "modelHistory": [
    {
      "sessionId": "session-from-audit",
      "model": "provider/model",
      "effectiveFrom": "2026-10-01T00:00:00.000Z",
      "effectiveUntil": "2027-01-01T00:00:00.000Z",
      "source": "verified session configuration and execution record"
    }
  ],
  "priceHistory": [
    {
      "model": "provider/model",
      "priceKey": "contract-q4",
      "effectiveFrom": "2026-10-01T00:00:00.000Z",
      "effectiveUntil": "2027-01-01T00:00:00.000Z",
      "source": "provider agreement Q4"
    }
  ]
}
```

```sh
npm run ledger -- evidence --db agentledger.sqlite --config project.json
npm run ledger -- budget --db agentledger.sqlite --config project.json --limit 250.00 --warn-at 80
```

`evidence` replaces the project’s saved attribution inputs. Keep the complete evidence document under your organization’s data controls. The `sync`, `report`, `budget`, and `alerts` commands use the configuration file for scope and read stored evidence from SQLite. See [the original Factory input contract](factory.md) for cards, explicit session-to-card associations, per-kickoff models, and rate keys.

## Synchronize and report

Set `AGENTLEDGER_FACTORY_TOKEN` to a read credential for the intended organization. Run the initial sync and repeat the same command whenever you want to collect new audit records.

```sh
npm run ledger -- sync --db agentledger.sqlite --config project.json \
  --base-url https://factory.example.org
npm run --silent ledger -- report --db agentledger.sqlite --config project.json --month 2026-12
npm run --silent ledger -- report --db agentledger.sqlite --config project.json --month 2026-12 --bundle > workspace.json
npm run --silent ledger -- alerts --db agentledger.sqlite --config project.json --month 2026-12
```

Use `npm start` and import `workspace.json` to view the workspace report in the existing dashboard. The budget summary describes its UTC month. The main table describes the month requested by `--month`, or all imported data when it is omitted.

### Cursor and retry behavior

Factory’s verified HTTP audit route is newest-first and exposes a `before` cursor. AgentLedger starts at the latest page on each run and persists the source origin, high-water timestamp and event ID, the last requested opaque cursor, and a generation counter. A subsequent sync scans back through the high-water mark with a five-minute overlap by default. Overlap includes the complete boundary timestamp and catches late events written within the window. `--overlap-minutes` adjusts the overlap. Use `--full` to find older backfills or to rescan after a credential gains visibility. The same project scope cannot silently change to another Factory origin in the same database.

A failed page leaves both rows and checkpoint unchanged. A retry in the same command retries the same page. An interrupted command starts again from the last successful checkpoint. Network failures and selected transient statuses retry up to three times by default. Authorization failures, wrong scope, cyclic cursors, and payload conflicts produce errors. `Retry-After` is honored within the 30-second per-delay limit. A longer requested wait returns the HTTP error for a later invocation. The CLI follows zero redirects and bounds each HTTP page to 8 MiB. `--max-pages` defaults to 1,000 and `--max-events` to 100,000 retained candidates per sync. A limited or failed scan never advances the checkpoint. The scanner holds the candidate batch in memory before committing; use the CLI on a host sized for the retained audit volume.

### Historical attribution

An explicit `runModels` record wins over session history. Its optional `priceKey` is an explicit choice of approved tariff for that kickoff. If session model history or price history applies, the complete observed interval must fit inside one verified window. The engine requires the audit `metadata.startedAt` and event `occurredAt` for time-window lookup. All windows are half-open in UTC, and overlapping evidence for the same scope and identity is rejected.

When historical tariffs exist for the model, AgentLedger requires a matching historical rate or an explicit approved override. A gap, tariff boundary, unknown run start, or unresolved price key leaves the run unpriced. An explicit kickoff model can still use the supplied model-keyed rate table when no historical tariffs are configured. A model recovered only from session history requires a dated tariff. For a known multi-model or multi-tariff run, supply independently measured normalized calls if you can establish their usage and allocation. Current Factory model defaults do not prove which historical model performed a run.

### Budgets and alerts

A budget has a positive USD limit and a configurable warning percentage from 1 to 99. Successful syncs, evidence changes and budget changes evaluate the current UTC month using the known estimated subtotal. A zero-priced subtotal with unpriced runs does not establish that the project is under budget. Project snapshots show billing coverage. Alert records capture the threshold, budget revision, known subtotal, coverage flag and timestamp. Each threshold is recorded once per project, UTC month and budget revision. Setting the same numeric budget and warning again preserves its revision. Alerts are local SQLite records you can list through the CLI; the workspace has no external alert delivery.

## Host-managed Factory card example

[`examples/factory-card-panel.mjs`](../examples/factory-card-panel.mjs) provides a server-side card reader and a small DOM renderer. The host resolves the viewer, enforces native card-read permission, loads the project’s SQLite bundle, and mounts the resulting summary in a host-managed extension or card slot. The sample checks authorization before accessing data and returns only summary fields. A cross-card shared turn is excluded before the report narrows to the chosen card.

```js
import { readFactoryCardCost } from './examples/factory-card-panel.mjs';

const summary = await readFactoryCardCost({ viewer, orgId, factoryProjectId, workItemId }, {
  canReadCard: (viewer, scope) => hostCardPermissions.canRead(viewer, scope),
  loadProjectInput: scope => ledger.snapshot(scope, { bundle: true }),
});
```

`hostCardPermissions` represents the embedding application’s authorization service. Put this server code behind the Factory host’s authenticated route and keep the SDK workspace server-side. The example is verified at the authorization and aggregation boundary. An installation does its own host UI wiring. It does not patch Factory or depend on an undocumented upstream extension registration API. [Mastra feature request #33161](https://github.com/mastra-ai/mastra/issues/33161)

## Synthetic demo

```sh
npm run demo:workspace
npm run --silent demo:workspace -- --bundle > synthetic-workspace.json
```

The demo uses SQLite, a synthetic paginated reader, the included audit fixture, and a fixed fixture month. Its USD rates and alert events are illustrative. Import the generated bundle to view the same synthetic totals and budget status in the dashboard. The real Factory integration test boots the released Factory package with LibSQL and its HTTP route on loopback.
