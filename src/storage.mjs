import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { summarizeFactory } from '../sdk/factory.mjs';
import { utcMonth } from '../sdk/time.mjs';
import { budgetPolicy, budgetStatus } from '../sdk/budgets.mjs';
import { canonicalJson, projectEvidence, projectScope } from './project-data.mjs';

const SCHEMA_VERSION = 1;
const APPLICATION_ID = 0x414c4447;
const SCHEMA = `
  CREATE TABLE projects (
    org_id TEXT NOT NULL, project_id TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '{"prices":{}}' CHECK (json_valid(evidence)),
    endpoint TEXT, head_id TEXT, head_at INTEGER, last_before TEXT, synced_at TEXT,
    generation INTEGER NOT NULL DEFAULT 0,
    budget_limit TEXT, budget_warn INTEGER, budget_revision INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (org_id, project_id),
    CHECK ((head_id IS NULL) = (head_at IS NULL)),
    CHECK ((budget_limit IS NULL) = (budget_warn IS NULL))
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE audit_events (
    org_id TEXT NOT NULL, project_id TEXT NOT NULL, id TEXT NOT NULL,
    occurred_at INTEGER NOT NULL, kickoff_id TEXT, payload TEXT NOT NULL CHECK (json_valid(payload)),
    PRIMARY KEY (org_id, project_id, id),
    FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, project_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX audit_kickoff ON audit_events (org_id, project_id, kickoff_id);
  CREATE INDEX audit_time ON audit_events (org_id, project_id, occurred_at, id);
  CREATE TABLE budget_alerts (
    org_id TEXT NOT NULL, project_id TEXT NOT NULL, period TEXT NOT NULL,
    revision INTEGER NOT NULL, threshold INTEGER NOT NULL,
    limit_usd TEXT NOT NULL, known_cost_usd TEXT NOT NULL, complete INTEGER NOT NULL CHECK (complete IN (0, 1)),
    created_at TEXT NOT NULL,
    PRIMARY KEY (org_id, project_id, period, revision, threshold),
    FOREIGN KEY (org_id, project_id) REFERENCES projects (org_id, project_id)
  ) STRICT, WITHOUT ROWID;
`;

function params({ orgId, factoryProjectId }) {
  return [orgId, factoryProjectId];
}

function secureFile(filename) {
  if (filename === ':memory:') return;
  // Create the local ledger with owner-only permissions without modifying an existing file.
  try { closeSync(openSync(filename, 'wx', 0o600)); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}

export class LedgerStore {
  #db;
  #clock;

  constructor(filename, { clock = () => new Date() } = {}) {
    if (typeof filename !== 'string' || filename.trim() === '' || filename.startsWith('file:')) {
      throw new TypeError('SQLite needs a local file path');
    }
    secureFile(filename);
    this.#db = new DatabaseSync(filename, { allowExtension: false });
    this.#clock = clock;
    try {
      this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
      this.#transaction(() => {
        const { user_version: version } = this.#db.prepare('PRAGMA user_version').get();
        const { application_id: application } = this.#db.prepare('PRAGMA application_id').get();
        if (version === SCHEMA_VERSION && application === APPLICATION_ID) return;
        if (version !== 0 || application !== 0 || this.#db.prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) {
          throw new Error('Unsupported AgentLedger database schema');
        }
        this.#db.exec(SCHEMA);
        this.#db.exec(`PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${SCHEMA_VERSION}`);
      });
      this.#db.exec('PRAGMA journal_mode=WAL;');
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() { this.#db.close(); }

  #transaction(work, mode = 'IMMEDIATE') {
    this.#db.exec(`BEGIN ${mode}`);
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #project(scope) {
    return this.#db.prepare('SELECT * FROM projects WHERE org_id=? AND project_id=?').get(...params(scope));
  }

  #ensure(scope) {
    this.#db.prepare('INSERT OR IGNORE INTO projects (org_id, project_id) VALUES (?, ?)').run(...params(scope));
    return this.#project(scope);
  }

  checkpoint(rawScope) {
    const row = this.#project(projectScope(rawScope));
    return {
      endpoint: row?.endpoint ?? null, headId: row?.head_id ?? null, headAt: row?.head_at ?? null,
      lastBefore: row?.last_before ?? null, syncedAt: row?.synced_at ?? null, generation: row?.generation ?? 0,
    };
  }

  #input(scope, row, period) {
    const events = this.#db.prepare('SELECT payload FROM audit_events WHERE org_id=? AND project_id=? ORDER BY occurred_at, id')
      .all(...params(scope)).map(event => JSON.parse(event.payload));
    return { ...(row ? JSON.parse(row.evidence) : { prices: {} }), events, scope, ...(period === undefined ? {} : { period }) };
  }

  #alerts(scope, period) {
    return this.#db.prepare(`SELECT period, revision, threshold, limit_usd AS limitUSD, known_cost_usd AS knownCostUSD,
      complete, created_at AS createdAt FROM budget_alerts WHERE org_id=? AND project_id=? AND (? IS NULL OR period=?)
      ORDER BY period DESC, revision DESC, threshold`).all(...params(scope), period ?? null, period ?? null)
      .map(row => ({ ...row, complete: row.complete === 1 }));
  }

  listAlerts(rawScope, period) {
    if (period !== undefined) utcMonth(period);
    return this.#alerts(projectScope(rawScope), period);
  }

  snapshot(rawScope, { period, bundle = false } = {}) {
    const scope = projectScope(rawScope);
    if (period !== undefined) utcMonth(period);
    return this.#transaction(() => {
      const row = this.#project(scope);
      const input = this.#input(scope, row, period);
      let budget = null;
      if (row?.budget_limit) {
        const budgetPeriod = period ?? this.#clock().toISOString().slice(0, 7);
        const monthly = summarizeFactory({ ...input, period: budgetPeriod });
        budget = { ...budgetStatus({ limitUSD: row.budget_limit, warnAt: row.budget_warn }, budgetPeriod,
          { ...monthly, complete: monthly.complete && Boolean(row.synced_at) }), alerts: this.#alerts(scope, budgetPeriod) };
      }
      const workspace = { syncedAt: row?.synced_at ?? null, budget };
      if (bundle) return { ...input, workspace };
      const report = summarizeFactory(input);
      return { ...report, complete: report.complete && Boolean(row?.synced_at), workspace };
    }, 'DEFERRED');
  }

  #updateAlerts(scope, row, now) {
    if (!row.budget_limit || !row.synced_at) return;
    const period = now.slice(0, 7);
    const report = summarizeFactory(this.#input(scope, row, period));
    const status = budgetStatus({ limitUSD: row.budget_limit, warnAt: row.budget_warn }, period, report);
    const insert = this.#db.prepare(`INSERT OR IGNORE INTO budget_alerts
      (org_id, project_id, period, revision, threshold, limit_usd, known_cost_usd, complete, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const threshold of status.reached) insert.run(...params(scope), period, row.budget_revision,
      threshold, status.limitUSD, status.knownCostUSD, Number(status.complete), now);
  }

  replaceEvidence(rawScope, config) {
    const scope = projectScope(rawScope);
    const evidence = projectEvidence(config, scope);
    return this.#transaction(() => {
      this.#ensure(scope);
      const row = this.#db.prepare('UPDATE projects SET evidence=? WHERE org_id=? AND project_id=? RETURNING *')
        .get(canonicalJson(evidence), ...params(scope));
      this.#updateAlerts(scope, row, this.#clock().toISOString());
      return evidence;
    });
  }

  setBudget(rawScope, limitUSD, warnAt) {
    const scope = projectScope(rawScope);
    const policy = budgetPolicy(limitUSD, warnAt);
    return this.#transaction(() => {
      let row = this.#ensure(scope);
      if (row.budget_limit !== policy.limitUSD || row.budget_warn !== policy.warnAt) {
        row = this.#db.prepare(`UPDATE projects SET budget_limit=?, budget_warn=?, budget_revision=budget_revision+1
          WHERE org_id=? AND project_id=? RETURNING *`).get(policy.limitUSD, policy.warnAt, ...params(scope));
      }
      this.#updateAlerts(scope, row, this.#clock().toISOString());
      return { ...policy, revision: row.budget_revision };
    });
  }

  commitSync(rawScope, expected, endpoint, head, lastBefore, events) {
    const scope = projectScope(rawScope);
    return this.#transaction(() => {
      const current = this.#ensure(scope);
      if (current.generation !== expected.generation) throw new Error('Sync checkpoint changed concurrently. Run sync again.');
      if (current.endpoint !== null && current.endpoint !== endpoint) throw new Error('Project is bound to another Factory origin');
      const lookup = this.#db.prepare('SELECT payload FROM audit_events WHERE org_id=? AND project_id=? AND id=?');
      const sameKickoff = this.#db.prepare('SELECT payload FROM audit_events WHERE org_id=? AND project_id=? AND kickoff_id=?');
      const insert = this.#db.prepare(`INSERT INTO audit_events (org_id, project_id, id, occurred_at, kickoff_id, payload)
        VALUES (?, ?, ?, ?, ?, ?)`);
      const validation = new Map();
      const checkedKickoffs = new Set();
      let inserted = 0;
      for (const entry of events) {
        const { event, occurredAt, kickoffId } = entry;
        const payload = canonicalJson(event);
        const old = lookup.get(...params(scope), event.id);
        if (old) {
          if (old.payload !== payload) throw new Error(`Conflicting stored audit event: ${event.id}`);
          continue;
        }
        if (kickoffId !== null && !checkedKickoffs.has(kickoffId)) {
          checkedKickoffs.add(kickoffId);
          for (const existing of sameKickoff.all(...params(scope), kickoffId)) {
            const previous = JSON.parse(existing.payload);
            validation.set(previous.id, previous);
          }
        }
        validation.set(event.id, event);
        insert.run(...params(scope), event.id, occurredAt, kickoffId, payload);
        inserted++;
      }
      summarizeFactory({ events: [...validation.values()], prices: {}, scope });
      const now = this.#clock().toISOString();
      const updated = this.#db.prepare(`UPDATE projects SET endpoint=?, head_id=?, head_at=?, last_before=?,
        synced_at=?, generation=generation+1 WHERE org_id=? AND project_id=? RETURNING *`)
        .get(endpoint, head?.id ?? current.head_id, head?.occurredAt ?? current.head_at, lastBefore ?? null, now, ...params(scope));
      this.#updateAlerts(scope, updated, now);
      return { inserted, duplicates: events.length - inserted, checkpoint: this.checkpoint(scope) };
    });
  }
}
