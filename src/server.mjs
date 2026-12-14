import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const html = 'text/html; charset=utf-8';
const js = 'text/javascript; charset=utf-8';
const json = 'application/json; charset=utf-8';
const routes = new Map([
  ['/', ['../web/index.html', html]],
  ['/app.mjs', ['../web/app.mjs', js]],
  ['/report-worker.mjs', ['../web/report-worker.mjs', js]],
  ['/styles.css', ['../web/styles.css', 'text/css; charset=utf-8']],
  ['/ledger.mjs', ['../sdk/ledger.mjs', js]],
  ['/value.mjs', ['../sdk/value.mjs', js]],
  ['/demo.json', ['../examples/demo.json', json]],
  ['/factory-demo.json', ['../examples/factory-demo.json', json]],
  ...['index', 'ledger', 'factory', 'value', 'history', 'time', 'budgets'].map(name => [`/sdk/${name}.mjs`, [`../sdk/${name}.mjs`, js]]),
]);

export function createDashboardServer() {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', [
      "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'",
      "worker-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    ].join('; '));
    const path = req.url?.split('?')[0];
    const entry = routes.get(path);
    if (!entry || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(new URL(entry[0], import.meta.url));
      res.writeHead(200, { 'Content-Type': entry[1], 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500).end();
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('PORT must be between 1 and 65535');
  createDashboardServer().listen(port, '127.0.0.1', () => console.log(`AgentLedger at http://127.0.0.1:${port}`));
}
