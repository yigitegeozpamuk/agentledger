import { aggregate, observedTotal, readPrices } from './ledger.mjs';
import { compareText, identifier, isRecord, items, record, tokenCount } from './value.mjs';
import { coveringVersion, historyIndex, provenance } from './history.mjs';
import { utcMillis, utcMonth } from './time.mjs';

export const FACTORY_RUN_ENDED = 'factory.run.ended';
const specialFields = [
  'reasoningTokens', 'cachedInputTokens', 'cacheCreationInputTokens',
  'cacheCreationInputTokens5m', 'cacheCreationInputTokens1h',
];
const tokenFields = ['promptTokens', 'completionTokens', 'totalTokens', ...specialFields];

function scopeFor(row, scope, label) {
  return {
    orgId: identifier(row.orgId === undefined ? scope.orgId : row.orgId, `${label} orgId`),
    project: identifier(row.factoryProjectId === undefined ? scope.factoryProjectId : row.factoryProjectId,
      `${label} factoryProjectId`),
  };
}

function scopedKey({ orgId, project }, ...parts) {
  return JSON.stringify([orgId, project, ...parts]);
}

function addUnique(map, key, value, label) {
  if (!map.has(key)) {
    map.set(key, value);
    return true;
  }
  if (JSON.stringify(map.get(key)) !== JSON.stringify(value)) throw new Error(`Conflicting ${label}`);
  return false;
}

function externalIssue(source) {
  if (typeof source?.url !== 'string') return null;
  try {
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (url.hostname === 'github.com') {
      const match = /^\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)\/?$/.exec(url.pathname);
      if (match) return `https://github.com/${match[1].toLowerCase()}/issues/${match[2]}`;
    }
    if (url.hostname === 'gitlab.com' && /^\/(?:[\w.-]+\/)+-\/issues\/[1-9]\d*\/?$/.test(url.pathname)) {
      return `${url.origin}${url.pathname.replace(/\/$/, '')}`;
    }
    if (url.hostname === 'linear.app') {
      const match = /^\/([\w-]+)\/issue\/([\w]+-[1-9]\d*)(?:\/[^/]+)?\/?$/i.exec(url.pathname);
      if (match) return `https://linear.app/${match[1].toLowerCase()}/issue/${match[2].toUpperCase()}`;
    }
  } catch {
    return null;
  }
  return null;
}

function scopedIndex(entries, scope, label, read) {
  const index = new Map();
  for (const entry of items(entries, label)) {
    const row = record(entry, label);
    const [id, value] = read(row);
    const key = scopedKey(scopeFor(row, scope, label), id);
    addUnique(index, key, value, `${label} entry: ${id}`);
  }
  return index;
}

function workItemFromTargets(targets, eventId, sessionWorkItem) {
  const ids = new Set();
  for (const entry of items(targets, `targets for ${eventId}`)) {
    const target = record(entry, `target for ${eventId}`);
    if (target.type === 'work_item') ids.add(identifier(target.id, `work item target for ${eventId}`));
  }
  if (ids.size > 1) return null;
  return ids.size === 1 ? ids.values().next().value : sessionWorkItem ?? null;
}

function reconcileSteps(usage, totals) {
  const { stepCount, stepsTruncated = 0, steps } = usage;
  if ((stepCount !== undefined && (!tokenCount(stepCount) || stepCount === 0)) || !tokenCount(stepsTruncated)) {
    return 'invalid_usage';
  }
  if (steps === undefined) {
    return stepCount === undefined && stepsTruncated === 0 ? null : 'invalid_usage';
  }
  if (!Array.isArray(steps) || (stepCount !== undefined && BigInt(stepCount) !== BigInt(steps.length) + BigInt(stepsTruncated))) {
    return 'invalid_usage';
  }
  if (steps.length === 0 && stepsTruncated === 0) return 'invalid_usage';

  const retainedTotals = new Map();
  let missingDirection = false;
  for (const step of steps) {
    if (!isRecord(step)) return 'invalid_usage';
    if (step.promptTokens === undefined || step.completionTokens === undefined) missingDirection = true;
    for (const field of tokenFields) {
      const count = step[field];
      if (count === undefined) continue;
      if (!tokenCount(count)) return 'invalid_usage';
      retainedTotals.set(field, (retainedTotals.get(field) ?? 0n) + BigInt(count));
    }
  }

  // Factory sums every reported field independently. A truncated prefix is a lower bound.
  for (const field of tokenFields) {
    const retained = retainedTotals.get(field);
    const total = totals[field] === undefined ? undefined : BigInt(totals[field]);
    if (stepsTruncated === 0 && retained !== total) return 'invalid_usage';
    if (retained !== undefined && (total === undefined || retained > total)) return 'invalid_usage';
  }
  return missingDirection ? 'unreported' : null;
}

function readUsage(usage) {
  const empty = { shared: [], input: null, output: null, total: null, specialTokens: false, tokenEvidence: null };
  if (usage === undefined || usage?.status === 'unreported') return { ...empty, reason: 'unreported' };
  if (!isRecord(usage) || usage.status !== 'recorded') return { ...empty, reason: 'invalid_usage' };

  // Preserve shared membership even when the totals are missing or invalid.
  const shared = usage.sharedWithKickoffIds === undefined ? [] : [...new Set(items(usage.sharedWithKickoffIds,
    'sharedWithKickoffIds').map(id => identifier(id, 'shared kickoff id')))].sort(compareText);
  const totals = usage.totals;
  if (!isRecord(totals) || tokenFields.some(field => totals[field] !== undefined && !tokenCount(totals[field]))) {
    return { ...empty, shared, reason: 'invalid_usage' };
  }
  const { promptTokens: input = null, completionTokens: output = null, totalTokens: total = null } = totals;
  if (input !== null && output !== null && total !== null && BigInt(input) + BigInt(output) !== BigInt(total)) {
    return { ...empty, shared, reason: 'invalid_usage' };
  }
  const stepStatus = reconcileSteps(usage, totals);
  if (stepStatus === 'invalid_usage') return { ...empty, shared, reason: stepStatus };
  const tokenEvidence = specialFields.map(field => totals[field] ?? null);
  return {
    shared, input, output, total, tokenEvidence,
    specialTokens: tokenEvidence.some(count => count > 0),
    reason: stepStatus ?? (input === null || output === null ? 'unreported' : null),
  };
}

function sharedUsage(runs) {
  const links = new Map();
  const byKickoff = new Map();
  for (const run of runs) {
    if (run.kickoffId === null) {
      if (run.shared.length) run.reason = 'unsplittable';
      continue;
    }
    const key = scopedKey(run, run.kickoffId);
    byKickoff.set(key, run);
    for (const otherId of run.shared) {
      if (otherId === run.kickoffId) throw new Error(`Shared usage references its own kickoff: ${otherId}`);
      const other = scopedKey(run, otherId);
      if (!links.has(key)) links.set(key, new Set());
      if (!links.has(other)) links.set(other, new Set());
      links.get(key).add(other);
      links.get(other).add(key);
    }
  }
  const groups = [];
  const visited = new Set();
  for (const key of [...links.keys()].sort(compareText)) {
    if (visited.has(key)) continue;
    const members = [key];
    visited.add(key);
    for (const member of members) {
      for (const linked of links.get(member)) {
        if (visited.has(linked)) continue;
        visited.add(linked);
        members.push(linked);
      }
    }
    const observed = members.map(member => byKickoff.get(member)).filter(Boolean);
    const { orgId, project } = observed[0];
    const reported = observed.filter(run => run.shared.length && run.reason !== 'invalid_usage');
    const [first] = reported;
    const consistent = first && reported.every(run => run.input === first.input && run.output === first.output &&
      observedTotal(run) === observedTotal(first));
    groups.push({
      orgId, project,
      kickoffIds: members.map(member => JSON.parse(member)[2]).sort(compareText),
      observedRuns: observed.length,
      inputTokens: consistent ? first.input : null,
      outputTokens: consistent ? first.output : null,
      totalTokens: consistent ? observedTotal(first)?.toString() ?? null : null,
    });
    for (const run of observed) run.reason = 'unsplittable';
  }
  for (const run of runs) {
    if (run.reason === 'unsplittable') {
      run.input = null;
      run.output = null;
      run.total = null;
    }
  }
  return groups;
}

export function summarizeFactory(value) {
  const input = record(value, 'input');
  const { events, nextCursor, period, workItemId: cardFilter, workItems = [], sessionLinks = [], runModels = [],
    modelHistory = [], priceHistory = [], scope = {} } = input;
  const month = period === undefined ? null : utcMonth(period);
  if (cardFilter !== undefined) identifier(cardFilter, 'workItemId');
  record(scope, 'scope');
  if (nextCursor !== undefined) identifier(nextCursor, 'nextCursor');
  const rates = readPrices(input.prices);
  const cards = scopedIndex(workItems, scope, 'workItems', row => [
    identifier(row.id, 'work item id'), externalIssue(row.externalSource),
  ]);
  const bindings = scopedIndex(sessionLinks, scope, 'sessionLinks', row => [
    identifier(row.sessionId, 'sessionId'), identifier(row.workItemId, 'workItemId'),
  ]);
  const models = scopedIndex(runModels, scope, 'runModels', row => {
    const model = identifier(row.model, 'model');
    return [identifier(row.kickoffId, 'kickoffId'), {
      model, source: provenance(row), priceKey: row.priceKey == null ? null : identifier(row.priceKey, 'priceKey'),
    }];
  });
  const modelVersions = historyIndex(modelHistory, 'modelHistory', row =>
    scopedKey(scopeFor(row, scope, 'modelHistory'), identifier(row.sessionId, 'sessionId')),
  row => ({ model: identifier(row.model, 'model'), source: provenance(row) }));
  const tariffVersions = historyIndex(priceHistory, 'priceHistory', row =>
    scopedKey(scopeFor(row, scope, 'priceHistory'), identifier(row.model, 'model')),
  row => ({ priceKey: identifier(row.priceKey, 'priceKey'), source: provenance(row) }));
  const auditIds = new Map();
  const unique = new Map();
  const auditReferences = new Map();
  const replays = new Map();
  let duplicateRuns = 0;
  let ignoredEvents = 0;

  for (const entry of items(events, 'events')) {
    const event = record(entry, 'audit event');
    if (identifier(event.action, 'audit action') !== FACTORY_RUN_ENDED) {
      ignoredEvents++;
      continue;
    }
    const eventId = identifier(event.id, 'audit event id');
    const tenant = scopeFor(event, scope, `audit event ${eventId}`);
    const metadata = event.metadata === undefined ? {} : record(event.metadata, `metadata for ${eventId}`);
    const { kickoffId = null, sessionId = null, role = null } = metadata;
    for (const [field, id] of Object.entries({ kickoffId, sessionId, role })) {
      if (id !== null) identifier(id, `${field} for ${eventId}`);
    }
    const sessionWorkItem = sessionId === null ? undefined : bindings.get(scopedKey(tenant, sessionId));
    const workItemId = workItemFromTargets(event.targets, eventId, sessionWorkItem);
    const issue = workItemId === null ? null : cards.get(scopedKey(tenant, workItemId)) ?? `card:${workItemId}`;
    const usage = readUsage(metadata.usage);
    const runId = kickoffId ?? `audit:${eventId}`;
    const startedAt = Number.isSafeInteger(metadata.startedAt) && metadata.startedAt >= 0 && metadata.startedAt <= 8.64e15
      ? metadata.startedAt : null;
    const endedAt = utcMillis(event.occurredAt);
    const facts = { ...tenant, kickoffId, sessionId, role, workItemId, issue, startedAt, endedAt, ...usage };
    addUnique(auditIds, JSON.stringify([tenant.orgId, eventId]), facts, `audit event: ${eventId}`);
    const key = scopedKey(tenant, kickoffId === null ? 'audit' : 'kickoff', kickoffId ?? eventId);
    if (!addUnique(unique, key, facts, `duplicate Factory run: ${runId}`)) {
      duplicateRuns++;
      replays.set(key, (replays.get(key) ?? 0) + 1);
    }
    const current = auditReferences.get(key);
    // Use a stable audit reference for equivalent rows produced by older writers or combined exports.
    if (current === undefined || compareText(eventId, current) < 0) {
      auditReferences.set(key, eventId);
    }
  }

  const allRuns = [...unique].sort(([a], [b]) => compareText(a, b)).map(([key, facts]) => {
    const { kickoffId, sessionId, startedAt, endedAt } = facts;
    const kickoff = kickoffId === null ? undefined : models.get(scopedKey(facts, kickoffId));
    const session = kickoff || sessionId === null ? undefined
      : coveringVersion(modelVersions.get(scopedKey(facts, sessionId)), startedAt, endedAt);
    const model = kickoff?.model ?? session?.model ?? null;
    const versions = model === null ? undefined : tariffVersions.get(scopedKey(facts, model));
    const tariff = kickoff?.priceKey ? undefined : coveringVersion(versions, startedAt, endedAt);
    const requiresHistoricalPrice = Boolean(versions || session);
    const priceKey = kickoff?.priceKey ?? tariff?.priceKey ?? (requiresHistoricalPrice ? null : model);
    return {
      ...facts, eventId: auditReferences.get(key), runId: kickoffId ?? `audit:${auditReferences.get(key)}`,
      repeatCount: replays.get(key) ?? 0, model, priceKey, modelEvidence: kickoff ? 'kickoff' : session ? 'session_history' : null,
      modelSource: kickoff?.source ?? session?.source ?? null,
      priceEvidence: kickoff?.priceKey ? 'explicit' : tariff ? 'history' : priceKey !== null ? 'table' : null,
      priceSource: tariff?.source ?? null,
      reason: facts.reason ?? (requiresHistoricalPrice && priceKey === null ? 'historical_price_unavailable' : null),
    };
  });
  const sharedGroups = sharedUsage(allRuns);
  const scopedRuns = cardFilter === undefined ? allRuns : allRuns.filter(run => run.workItemId === cardFilter);
  const runs = month === null ? scopedRuns : scopedRuns.filter(run =>
    run.endedAt !== null && run.endedAt >= month.start && run.endedAt < month.end);
  const undatedRuns = month === null ? 0 : scopedRuns.filter(run => run.endedAt === null).length;
  const filtered = month !== null || cardFilter !== undefined;
  const selectedShared = filtered ? new Set(runs.filter(run => run.kickoffId !== null && run.reason === 'unsplittable')
    .map(run => scopedKey(run, run.kickoffId))) : null;
  const report = aggregate(runs, rates, !filtered ? duplicateRuns : runs.reduce((count, run) => count + run.repeatCount, 0), true);
  return {
    ...report, source: 'mastra-factory', ignoredEvents, sharedGroups: !filtered ? sharedGroups : sharedGroups.filter(group =>
      group.kickoffIds.some(id => selectedShared.has(scopedKey(group, id)))),
    unattributedRuns: runs.filter(run => run.issue === null).length,
    hasMoreAuditEvents: nextCursor !== undefined,
    ...(period === undefined ? {} : { period, undatedRuns }),
    complete: report.complete && nextCursor === undefined && undatedRuns === 0,
  };
}

export async function collectFactoryAudit(loadPage, { maxPages = 1000, signal } = {}) {
  if (typeof loadPage !== 'function') throw new TypeError('loadPage must be a function');
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) throw new TypeError('maxPages must be a positive safe integer');
  const events = [];
  const cursors = new Set();
  let before;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
    signal?.throwIfAborted();
    const page = record(await loadPage({ before, signal }), 'audit page');
    signal?.throwIfAborted();
    for (const event of items(page.events, 'audit page events')) events.push(event);
    if (page.nextCursor === undefined) return { events };
    before = identifier(page.nextCursor, 'nextCursor');
    if (cursors.has(before)) throw new Error('Factory audit pagination repeated a cursor');
    cursors.add(before);
  }
  throw new Error(`Factory audit pagination exceeded ${maxPages} pages`);
}
