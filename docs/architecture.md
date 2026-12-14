# AgentLedger architecture

AgentLedger reads completed Factory runs and produces issue-level token, cost, and coverage reports. It supports a local SQLite workspace and direct JSON imports through the same accounting SDK.

```mermaid
flowchart LR
    F["Mastra Factory<br/>Authenticated audit endpoint"]
    E["Operator evidence<br/>Cards · model history · USD tariffs"]
    subgraph Local["Operator-owned Node.js process"]
        S["Incremental reader<br/>before cursor · overlap · bounded retry"]
        D[("SQLite<br/>Audit rows · checkpoint · evidence · alerts")]
        K["Attribution SDK<br/>Scope · kickoff identity · shared turns · exact USD"]
        Q["Workspace CLI<br/>Reports · budgets · alerts · import bundles"]
        C["Optional Factory host adapter<br/>Viewer authorization · card-only summary"]
        S -->|"Atomic successful sync"| D
        D --> K
        K --> Q
        K --> C
        K -->|"Known monthly subtotal"| D
    end
    subgraph Browser["Browser on loopback"]
        W["Web Worker<br/>Parse · attribute · aggregate · serialize"]
        P["AgentLedger dashboard<br/>Issue table · coverage · project budgets"]
        W -->|"Render summary; export JSON on demand"| P
    end
    F -->|"Read-only HTTPS"| S
    E --> D
    Q -->|"Operator imports local JSON"| W
    W -.->|"Uses the same SDK"| K
    C --> V["Host-managed card slot"]

    classDef boundary fill:#ecf2ed,stroke:#426b52,color:#14251e
    classDef app fill:#fafbf8,stroke:#8b9b8e,color:#14251e
    class D,K,W boundary
    class F,E,S,Q,C,P,V app
```

## Sync and failure semantics

1. The reader starts with the latest audit page. It requests older pages with Factory’s opaque `before` cursor until a completed checkpoint minus the configured overlap is reached. The first sync and explicit full scans continue to the oldest available page.
2. The CLI validates scope, event order and audit identity. Transient network errors and selected HTTP responses use bounded retries. Unauthorized requests and redirects stop the sync.
3. One SQLite transaction inserts rows, validates conflicting replays, records any budget alerts and advances the checkpoint. A stale concurrent sync or failed write rolls back the transaction. A restarted process uses the last completed checkpoint and rereads its configured overlap.
4. Reporting resolves shared turns across the imported audit data before filtering by month or card. This keeps an unsplittable peer visible to the accounting logic even when the peer lies outside the selected period or card.

## Trust boundaries

The Factory authorization token stays in the CLI process environment. Workspace files and bundles are operational data that can include raw audit metadata. The dashboard serves static assets on loopback and processes files in a browser worker. The optional card adapter uses the host’s authorized viewer and returns cost and coverage fields; the browser receives neither raw audits nor credentials.

The SQLite file is a local store. OS access controls protect it. The CLI creates new database files with owner-only permissions on POSIX and does not provide database encryption. Keep the database, WAL files and evidence backups within the same access boundary.
