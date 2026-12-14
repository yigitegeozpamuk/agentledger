import { setTimeout as sleep } from 'node:timers/promises';
import { FACTORY_RUN_ENDED } from '../sdk/factory.mjs';
import { identifier, items, record } from '../sdk/value.mjs';

const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_RETRY_WAIT_MS = 30_000;

export function factoryAuditEndpoint(baseUrl, projectId) {
  const base = new URL(identifier(baseUrl, 'Factory base URL'));
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash) {
    throw new Error('Use an HTTPS Factory origin or a loopback HTTP origin without credentials');
  }
  const project = identifier(projectId, 'factoryProjectId');
  if (project === '.' || project === '..') throw new TypeError('Invalid factoryProjectId');
  return new URL(`/web/factory/projects/${encodeURIComponent(project)}/audit`, base).toString();
}

async function readJson(response) {
  const length = Number(response.headers.get('content-length'));
  if (length > MAX_PAGE_BYTES) {
    await response.body?.cancel();
    throw new Error('Factory audit page exceeds 8 MiB');
  }
  if (!response.body) throw new Error('Factory audit returned an empty body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '';
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_PAGE_BYTES) throw new Error('Factory audit page exceeds 8 MiB');
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  try { return JSON.parse(body); }
  catch { throw new Error('Factory audit page is not valid JSON'); }
}

function retryAfter(value, now) {
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : Math.max(0, time - now);
}

export function createFactoryAuditReader({ baseUrl, projectId, token, limit = 200, retries = 3,
  timeoutMs = 30_000, request = fetch, wait = sleep, now = Date.now }) {
  const endpoint = factoryAuditEndpoint(baseUrl, projectId);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new RangeError('Factory page size must be 1–200');
  if (!Number.isInteger(retries) || retries < 0 || retries > 8) throw new RangeError('Retries must be 0–8');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000) throw new RangeError('Timeout must be 1–300000 ms');
  const credential = typeof token === 'string' ? token.trim() : '';
  if (!credential) throw new Error('Set AGENTLEDGER_FACTORY_TOKEN to a read token for the Factory organization');
  const headers = { Accept: 'application/json', Authorization: `Bearer ${credential}` };
  return {
    endpoint,
    async readPage({ before, signal } = {}) {
      const url = new URL(endpoint);
      url.searchParams.set('actions', FACTORY_RUN_ENDED);
      url.searchParams.set('limit', String(limit));
      if (before !== undefined) url.searchParams.set('before', identifier(before, 'before cursor'));
      for (let attempt = 0; ; attempt++) {
        signal?.throwIfAborted();
        const deadline = AbortSignal.timeout(timeoutMs);
        const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
        let response;
        try {
          response = await request(url, { headers, redirect: 'manual', signal: requestSignal });
        } catch {
          signal?.throwIfAborted();
          if (attempt === retries) throw new Error('Factory audit network request failed after retry attempts');
          await wait(Math.min(250 * 2 ** attempt, 4000), undefined, { signal });
          continue;
        }
        if (response.ok) {
          let page;
          try {
            page = record(await readJson(response), 'Factory audit page');
          } catch (error) {
            signal?.throwIfAborted();
            // HTTP headers can arrive before an interrupted or timed-out response body.
            if (!(deadline.aborted || error instanceof TypeError && error.cause) || attempt === retries) throw error;
            await wait(Math.min(250 * 2 ** attempt, 4000), undefined, { signal });
            continue;
          }
          items(page.events, 'Factory audit events');
          if (page.nextCursor !== undefined) identifier(page.nextCursor, 'nextCursor');
          return page;
        }
        await response.body?.cancel().catch(() => {});
        const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
        const delay = retryAfter(response.headers.get('retry-after'), now()) ?? Math.min(250 * 2 ** attempt, 4000);
        if (!retryable || attempt === retries || delay > MAX_RETRY_WAIT_MS) {
          throw new Error(`Factory audit request failed with HTTP ${response.status}`);
        }
        await wait(delay, undefined, { signal });
      }
    },
  };
}
