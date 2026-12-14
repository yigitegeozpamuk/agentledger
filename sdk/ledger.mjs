import { compareText, identifier, items, record, tokenCount } from './value.mjs';

// A USD-per-million rate with three decimal places becomes integer nano-USD per token.
function rate(value) {
  if (typeof value !== 'string' || !/^\d{1,18}(\.\d{1,3})?$/.test(value)) {
    throw new TypeError('Price must be a nonnegative decimal string with up to 18 whole and 3 fractional digits');
  }
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

function usd(nanoUsd) {
  const digits = nanoUsd.toString().padStart(10, '0');
  return `${digits.slice(0, -9)}.${digits.slice(-9)}`;
}

export function readPrices(value) {
  return new Map(Object.entries(record(value, 'prices')).map(([key, price]) => {
    identifier(key, 'price key');
    const { input, output, tokenPolicy } = record(price, `prices[${key}]`);
    if (tokenPolicy !== undefined && tokenPolicy !== 'flat') {
      throw new TypeError(`Invalid tokenPolicy for price ${key}`);
    }
    return [key, { input: rate(input), output: rate(output), tokenPolicy }];
  }));
}

export function estimateRun(run, rates) {
  if (run.reason) return { reason: run.reason, cost: null };
  if (run.model === null) return { reason: 'unknown_model', cost: null };
  const price = rates.get(run.priceKey ?? run.model);
  if (!price) return { reason: 'unknown_model_price', cost: null };
  if (run.specialTokens && price.tokenPolicy !== 'flat') {
    return { reason: 'unsupported_token_pricing', cost: null };
  }
  return { reason: null, cost: BigInt(run.input) * price.input + BigInt(run.output) * price.output };
}

export function observedTotal(run) {
  if (run.total != null) return BigInt(run.total);
  return run.input === null || run.output === null ? null : BigInt(run.input) + BigInt(run.output);
}

export function aggregate(runs, rates, duplicateRuns, factory = false) {
  const buckets = new Map();
  const unknownRuns = [];
  const runDetails = [];
  let total = 0n;

  for (const run of runs) {
    const { project, issue, runId } = run;
    const { cost, reason } = estimateRun(run, rates);
    const key = JSON.stringify(factory ? [run.orgId, project, issue] : [project, issue]);
    if (!buckets.has(key)) {
      buckets.set(key, {
        project, issue, ...(factory ? { orgId: run.orgId } : {}),
        runs: 0, pricedRuns: 0, cost: 0n, input: 0n, output: 0n, totalTokens: 0n, runsWithTotals: 0, unknownReasons: {},
      });
    }
    const bucket = buckets.get(key);
    bucket.runs++;
    if (run.input !== null) bucket.input += BigInt(run.input);
    if (run.output !== null) bucket.output += BigInt(run.output);
    const totalTokens = factory ? observedTotal(run) : null;
    if (totalTokens !== null) {
      bucket.totalTokens += totalTokens;
      bucket.runsWithTotals++;
    }
    if (cost === null) {
      bucket.unknownReasons[reason] = (bucket.unknownReasons[reason] ?? 0) + 1;
      unknownRuns.push({ project, issue, runId, reason, ...(factory ? { orgId: run.orgId, auditEventId: run.eventId } : {}) });
    } else {
      bucket.cost += cost;
      total += cost;
      bucket.pricedRuns++;
    }
    if (factory) {
      const { orgId, eventId, kickoffId, sessionId, workItemId, role, model, priceKey, input, output } = run;
      runDetails.push({
        orgId, project, issue, runId, auditEventId: eventId, kickoffId, sessionId, workItemId, role, model, priceKey,
        occurredAt: run.endedAt === null ? null : new Date(run.endedAt).toISOString(),
        modelEvidence: run.modelEvidence, modelSource: run.modelSource,
        priceEvidence: run.priceEvidence, priceSource: run.priceSource,
        inputTokens: input, outputTokens: output, totalTokens: totalTokens?.toString() ?? null, estimatedCostUSD: cost === null ? null : usd(cost), reason,
      });
    }
  }

  const issues = [...buckets.values()].map(({ cost, input, output, totalTokens, runsWithTotals, ...bucket }) => ({
    ...bucket,
    reportedInputTokens: input.toString(),
    reportedOutputTokens: output.toString(),
    ...(factory ? { reportedTotalTokens: totalTokens.toString(), runsWithTotals } : {}),
    estimatedKnownCostUSD: usd(cost),
    complete: bucket.runs === bucket.pricedRuns,
  })).sort(factory
    ? (a, b) => compareText(a.orgId, b.orgId) || compareText(a.project, b.project) || compareText(a.issue ?? '', b.issue ?? '')
    : (a, b) => a.project.localeCompare(b.project) || String(a.issue).localeCompare(String(b.issue)));

  return {
    currency: 'USD', uniqueRuns: runs.length, duplicateRuns,
    estimatedKnownCostUSD: usd(total), complete: unknownRuns.length === 0, unknownRuns, issues,
    ...(factory ? { runs: runDetails } : {}),
  };
}

function requireTokens(value, label) {
  if (!tokenCount(value)) throw new TypeError(`${label} must be a nonnegative safe integer`);
  return value;
}

export function summarize(value) {
  const { runs, prices } = record(value, 'input');
  const rates = readPrices(prices);
  const unique = new Map();
  for (const entry of items(runs, 'runs')) {
    const raw = record(entry, 'run');
    const runId = identifier(raw.runId, 'runId');
    const project = identifier(raw.project, 'project');
    const model = identifier(raw.model, 'model');
    const issue = raw.issue == null ? null : identifier(raw.issue, 'issue');
    const status = raw.usageStatus;
    if (!['reported', 'unreported', 'unsplittable'].includes(status)) throw new TypeError('Invalid usageStatus');
    const input = status === 'reported' ? requireTokens(raw.inputTokens, 'inputTokens') : null;
    const output = status === 'reported' ? requireTokens(raw.outputTokens, 'outputTokens') : null;
    const key = JSON.stringify([project, runId]);
    const run = { runId, project, issue, model, input, output, reason: status === 'reported' ? null : status };
    if (unique.has(key) && JSON.stringify(unique.get(key)) !== JSON.stringify(run)) {
      throw new Error(`Conflicting duplicate run: ${runId}`);
    }
    unique.set(key, run);
  }
  return aggregate([...unique.values()], rates, runs.length - unique.size);
}
