import { utcMonth } from './time.mjs';

function usdNanos(value) {
  if (typeof value !== 'string' || !/^\d{1,18}(?:\.\d{1,9})?$/.test(value)) throw new TypeError('Invalid USD amount');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, '0'));
}

function usdText(amount) {
  const digits = amount.toString().padStart(10, '0');
  return `${digits.slice(0, -9)}.${digits.slice(-9)}`;
}

export function budgetPolicy(limitUSD, warnAt = 80) {
  const limit = usdNanos(limitUSD);
  if (limit <= 0n) throw new RangeError('Budget must be greater than zero');
  if (!Number.isInteger(warnAt) || warnAt < 1 || warnAt >= 100) throw new RangeError('Budget warning must be 1–99 percent');
  return { limitUSD: usdText(limit), warnAt };
}

export function budgetStatus(policy, period, report) {
  utcMonth(period);
  const limit = usdNanos(policy.limitUSD);
  // SDK-generated subtotals can exceed the parser's input width after aggregation.
  const known = BigInt(report.estimatedKnownCostUSD.replace('.', ''));
  const reached = [policy.warnAt, 100].filter(percent => known * 100n >= limit * BigInt(percent));
  return { period, limitUSD: policy.limitUSD, warnAt: policy.warnAt, knownCostUSD: report.estimatedKnownCostUSD,
    reached, complete: report.complete, pricedRuns: report.uniqueRuns - report.unknownRuns.length,
    totalRuns: report.uniqueRuns };
}
