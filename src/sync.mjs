import { FACTORY_RUN_ENDED } from '../sdk/factory.mjs';
import { utcMillis } from '../sdk/time.mjs';
import { identifier, items, record } from '../sdk/value.mjs';
import { projectScope } from './project-data.mjs';

function auditEntry(raw, scope) {
  const event = record(raw, 'Factory audit event');
  const id = identifier(event.id, 'Factory audit event id');
  if (event.action !== FACTORY_RUN_ENDED) throw new Error('Factory audit page contains a non-run event');
  if ((event.orgId !== undefined && event.orgId !== scope.orgId) ||
      (event.factoryProjectId !== undefined && event.factoryProjectId !== scope.factoryProjectId)) {
    throw new Error(`Factory audit event has a different scope: ${id}`);
  }
  const occurredAt = utcMillis(event.occurredAt);
  if (occurredAt === null) throw new TypeError(`Invalid audit event timestamp: ${id}`);
  const kickoff = event.metadata?.kickoffId;
  return { event: { ...event, occurredAt: new Date(occurredAt).toISOString() }, occurredAt, kickoffId: kickoff == null ? null : identifier(kickoff, 'kickoffId') };
}

export async function syncFactory({ store, scope: rawScope, reader, full = false, overlapMs = 300_000,
  maxPages = 1000, maxEvents = 100_000, signal }) {
  const scope = projectScope(rawScope);
  if (!Number.isSafeInteger(overlapMs) || overlapMs < 0) throw new RangeError('Overlap must be nonnegative milliseconds');
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) throw new RangeError('Page limit must be a positive integer');
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) throw new RangeError('Event limit must be a positive integer');
  const checkpoint = store.checkpoint(scope);
  if (checkpoint.endpoint !== null && checkpoint.endpoint !== reader.endpoint) throw new Error('Project is bound to another Factory origin');
  const oldest = full || checkpoint.headAt === null ? -Infinity : checkpoint.headAt - overlapMs;
  const batch = [];
  const cursors = new Set();
  let previousTime = Infinity;
  let before;
  let head;

  for (let pages = 1; pages <= maxPages; pages++) {
    signal?.throwIfAborted();
    const page = record(await reader.readPage({ before, signal }), 'Factory audit page');
    signal?.throwIfAborted();
    let reachedBoundary = false;
    for (const raw of items(page.events, 'Factory audit events')) {
      const entry = auditEntry(raw, scope);
      if (entry.occurredAt > previousTime) throw new Error('Factory audit events are out of newest-first order');
      previousTime = entry.occurredAt;
      if (entry.occurredAt < oldest) { reachedBoundary = true; continue; }
      // A stale or empty first page must not move the saved high-water mark backwards.
      if (!head && (checkpoint.headAt === null || entry.occurredAt > checkpoint.headAt ||
          (entry.occurredAt === checkpoint.headAt && entry.event.id > checkpoint.headId))) {
        head = { id: entry.event.id, occurredAt: entry.occurredAt };
      }
      if (batch.length >= maxEvents) throw new Error(`Factory audit sync exceeded ${maxEvents} events. The checkpoint was preserved.`);
      batch.push(entry);
    }
    if (reachedBoundary || page.nextCursor === undefined) {
      return { pages, ...store.commitSync(scope, checkpoint, reader.endpoint, head, before, batch) };
    }
    before = identifier(page.nextCursor, 'nextCursor');
    if (cursors.has(before)) throw new Error('Factory audit pagination repeated a cursor');
    cursors.add(before);
  }
  throw new Error(`Factory audit sync exceeded ${maxPages} pages. The checkpoint was preserved.`);
}
