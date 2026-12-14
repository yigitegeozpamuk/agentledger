# AgentLedger v0.3.0 Beta

AgentLedger adds a local SQLite workspace for tracking known estimated model costs from Mastra Factory audit rows. The independent CLI, dashboard and TypeScript SDK provide issue-level pricing coverage.

AgentLedger is an independent project. It is not affiliated with or endorsed by Mastra. All bundled demo data and rates are synthetic.

## Changes

- Save Factory audit data, attribution evidence, sync checkpoints, monthly budgets and alerts in SQLite.
- Synchronize incrementally through the official paginated audit endpoint with overlap, retry limits, and atomic checkpoint writes.
- Resolve models and rates from verified historical windows. Retain the reason when historical evidence cannot establish a price.
- Evaluate monthly budgets using known costs and keep local records when a warning or limit is reached.
- Process browser imports, aggregation and report serialization in a Web Worker. View budgets when importing a workspace bundle.
- Exercise the released Factory audit producer, HTTP endpoint and SQLite synchronization in a dedicated CI job. The host card example exposes authorization-scoped summary data for custom integration.

## Install and try

Use Node.js 22.13 or later. Run `npm ci` for development and Mastra examples, `npm start` for the local dashboard, and `npm run demo:workspace` for a synthetic SQLite report. The dependency-free ESM SDK can be packed locally with `npm pack ./sdk`. See the [integration guide](workspace.md), [architecture](architecture.md), and [README](../README.md).

## Release decisions

- The original project files are licensed under [MIT](../LICENSE). The [licensing record](licensing.md) and [third-party notices](../THIRD_PARTY_NOTICES.md) cover original material and third-party distribution terms.
- The current estimate covers available usage and verified rates. Hosted tenant authorization and provider invoice reconciliation remain deployment-specific verification steps. Budget alerts are local and do not enforce spending stops.
- The card example is a host integration point. Factory’s built-in cost route and card UI remain upstream acceptance criteria for [#33161](https://github.com/mastra-ai/mastra/issues/33161). See the [known limitations](../README.md#known-limitations).

## Verification commands

```sh
npm ci
npm test
npm run typecheck
npm ci --prefix integration-tests --ignore-scripts
npm test --prefix integration-tests
npm pack ./sdk --dry-run
```

Run the browser checks against the local dashboard; see the [README](../README.md). The Factory job uses Node 22.19 or later, pinned Factory and LibSQL dependencies, private temporary state and loopback HTTP. It requires no tenant token or model provider key. The local Mastra/Ollama command is separate because it uses an installed model.
