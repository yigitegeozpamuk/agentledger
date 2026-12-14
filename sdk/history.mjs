import { identifier, items, record } from './value.mjs';
import { utcMillis } from './time.mjs';

// A lookup returns evidence only when one verified window covers the entire run.
export function historyIndex(entries, label, keyFor, readValue) {
  const index = new Map();
  for (const entry of items(entries, label)) {
    const row = record(entry, label);
    const from = utcMillis(row.effectiveFrom);
    const until = row.effectiveUntil == null ? Infinity : utcMillis(row.effectiveUntil);
    if (from === null || until === null || until <= from) throw new TypeError(`${label} has an invalid UTC interval`);
    const key = keyFor(row);
    const versions = index.get(key) ?? [];
    versions.push({ from, until, value: readValue(row) });
    index.set(key, versions);
  }
  for (const versions of index.values()) {
    versions.sort((a, b) => a.from - b.from);
    for (let i = 1; i < versions.length; i++) {
      if (versions[i - 1].until > versions[i].from) throw new Error(`Overlapping ${label} intervals`);
    }
  }
  return index;
}

export function coveringVersion(versions, startedAt, endedAt) {
  if (!versions || startedAt === null || endedAt === null || endedAt < startedAt) return undefined;
  let low = 0;
  let high = versions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (versions[middle].from <= startedAt) low = middle + 1;
    else high = middle;
  }
  const match = versions[low - 1];
  return match && endedAt < match.until ? match.value : undefined;
}

export function provenance(row) {
  return row.source === undefined ? null : identifier(row.source, 'evidence source');
}
