# AgentLedger

AgentLedger estimates model spend by issue or work-item card from Mastra Factory audit events. A report includes known estimated USD cost, reported tokens, run counts, and the reasons that prevented pricing.

AgentLedger is an independent project. It is not affiliated with or endorsed by Mastra. It implements an external reporting workflow discussed in [Mastra issue #33161](https://github.com/mastra-ai/mastra/issues/33161). Factory’s native cost route and card UI remain upstream work.

## Quick start

Use Node.js 22.13 or later for the full project. The dashboard, CLI, and accounting tests use the Node standard library and the included SDK.

```sh
npm start
npm run demo
node src/cli.mjs examples/factory-demo.json
npm test
```

Open [the local dashboard](http://127.0.0.1:4173). The initial view is a labeled synthetic Factory report. Use **Import JSON** to open a Factory input document or a normalized run file, filter the issue table, and export the complete report as JSON. Files up to 20 MiB are analyzed in a browser Web Worker. The dashboard server binds to loopback and serves static files. Set `PORT` to choose another port.

The CLI reads the same input documents and writes the report to stdout. Invalid documents and conflicting duplicate evidence produce an error on stderr and exit code 1. The [Factory input](examples/factory-demo.json), [normalized input](examples/demo.json), and [normalized report](examples/demo-report.json) are synthetic fixtures. Their rates and totals are illustrative.

## Use a persistent workspace

```sh
npm run demo:workspace
npm run --silent demo:workspace -- --bundle > synthetic-workspace.json
```

Import the synthetic workspace bundle to see issue costs and monthly budget status. For your own project, use `npm run ledger -- --help`. The [workspace guide](docs/workspace.md) covers SQLite setup, Factory pull sync, historical evidence, budgets, alerts, and the host card example. See the [architecture diagram](docs/architecture.md) and [beta release notes](docs/RELEASE.md).

## Analyze your Factory data

Read your authorized Factory audit pages and attach the organization/project scope, verified per-kickoff model evidence, and effective USD rates. Work-item records optionally let the ledger roll multiple cards for the same external issue into a single row. The [Factory integration guide](docs/factory.md) describes the source schema, the exporter, and the report’s coverage rules.

Workspace databases and bundles can contain raw audit metadata, and exports can include issue identifiers and titles. Keep credentials, databases, audit files, and reports in an access-controlled location. Use the ignored `private/` directory for local files with custom names. [Workspace guide](docs/workspace.md)

## Use the SDK

The ESM SDK has TypeScript declarations and zero runtime dependencies. Pack it locally from the project root and install the archive in another project.

```sh
npm pack ./sdk
```

```sh
npm install /path/to/agentledger-sdk-0.3.0.tgz
```

Call `summarizeFactory` with enriched audit data, `summarize` with normalized usage, or `analyze` with parsed JSON in either format. Use `collectFactoryAudit` with an authenticated page loader to exhaust Factory cursors. See the [SDK API and examples](sdk/README.md).

## Run with local Mastra and Ollama

With Ollama running and `qwen2.5:1.5b` installed, run the three-role Mastra Agent example on a synthetic issue. This path disables Mastra telemetry, sends the prompt to your local Ollama service, and writes normalized usage. The configured zero rate represents direct model API fees for this setup. Compute and infrastructure costs are outside that rate.

```sh
npm ci
npm run live -- --offline --output local-usage.json
node src/cli.mjs local-usage.json
```

Without `--offline`, the example reads public GitHub issue `mastra-ai/mastra#33161` and sends it to the same loopback model. The output defaults to `live-runs.json`. The [Mastra tool example](examples/mastra-tool.ts) exposes the normalized reporting API as a read-only Mastra tool.

## License status

AgentLedger’s original project files are licensed under the [MIT License](LICENSE). See the [licensing and provenance record](docs/licensing.md) and [third-party notices](THIRD_PARTY_NOTICES.md) for the distribution scope and upstream terms.

## Development and verification

```sh
npm ci
npm test
npm run typecheck
npm ci --prefix integration-tests --ignore-scripts
npm test --prefix integration-tests
npm pack ./sdk --dry-run
```

The Node suite exercises the original normalized contract, native Factory attribution, duplicate and shared usage behavior, monetary precision, pagination, CLI behavior, and the dashboard’s static asset allowlist. TypeScript checks both SDK consumption and the Mastra tool. Run the browser checks against a running dashboard with the [Playwright CLI](https://github.com/microsoft/playwright-cli).

```sh
playwright-cli -s=agentledger open http://127.0.0.1:4173 --browser=chrome
playwright-cli -s=agentledger run-code --filename=browser-checks/dashboard.js
playwright-cli -s=agentledger close
```

Factory compatibility was checked against the pinned source and the released `@mastra/factory@0.34.0` audit observer, LibSQL storage, and paginated HTTP route using controlled local runs. The Mastra/Ollama command separately exercises local Mastra agents against the installed model.

## Known limitations

- Cost and budget totals depend on reported usage, verified historical model evidence, and applicable tariffs. Runs with missing evidence or shared usage that cannot be split have separate coverage indicators. Provider-specific tariff tiers and non-model charges are outside the calculation. Provider invoices and hosted Factory tenant authorization require separate verification. [Factory integration guide](docs/factory.md)
- Budget alerts are local SQLite records calculated against known spend within a UTC calendar month. External delivery and spending enforcement are outside the beta. [Workspace guide](docs/workspace.md)
- Sync has bounded pages, retries, and in-memory batches. Late records outside the overlap window require a full rescan. Browser imports are capped at 20 MiB, and the included dashboard server is local-only. [Workspace guide](docs/workspace.md) · [Architecture](docs/architecture.md)
- The card example requires host-supplied authorization and UI wiring. It does not install a native Factory feature. [Host integration example](docs/workspace.md#host-managed-factory-card-example)
