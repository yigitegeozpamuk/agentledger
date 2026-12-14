const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('en-US');
const pageSize = 25;
const reasons = {
  unreported: 'Missing usage',
  invalid_usage: 'Invalid usage',
  unknown_model: 'Model identity missing',
  unknown_model_price: 'Price unavailable',
  historical_price_unavailable: 'Historical rate unavailable',
  unsplittable: 'Shared turn',
  unsupported_token_pricing: 'Token pricing requires review',
};
let report;
let rankedIssues = [];
let pendingWorker;
let activeWorker;
let page = 0;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function usd(value) {
  const [whole, fraction] = value.split('.');
  return `$${number.format(BigInt(whole))}.${fraction.replace(/0+$/, '').padEnd(2, '0')}`;
}

function issueLabel(issue) {
  if (issue === null) return 'Unattributed';
  const github = /^https:\/\/github\.com\/(.+)\/issues\/(\d+)$/.exec(issue);
  if (github) return `${github[1]} #${github[2]}`;
  const linear = /^https:\/\/linear\.app\/[^/]+\/issue\/(.+)$/.exec(issue);
  if (linear) return linear[1];
  if (issue.startsWith('card:')) return `Card ${issue.slice(5)}`;
  return issue;
}

function updateTable() {
  const query = $('search').value.trim().toLowerCase();
  const filter = $('coverage-filter').value;
  const filtered = rankedIssues.filter(issue => {
    const searchText = [issue.project, issue.orgId, issueLabel(issue.issue), issue.issue].join(' ').toLowerCase();
    return searchText.includes(query) && (filter === 'all' || issue.complete === (filter === 'complete'));
  });
  const start = page * pageSize;
  const end = Math.min(start + pageSize, filtered.length);
  const rows = document.createDocumentFragment();
  for (const issue of filtered.slice(start, end)) {
    const row = el('tr');
    const name = el('th', issueLabel(issue.issue));
    name.scope = 'row';
    name.append(el('span', issue.orgId ? `${issue.project} · ${issue.orgId}` : issue.project, 'project'));
    const cost = issue.pricedRuns ? usd(issue.estimatedKnownCostUSD) : '—';
    const tokens = issue.reportedTotalTokens === undefined
      ? BigInt(issue.reportedInputTokens) + BigInt(issue.reportedOutputTokens)
      : BigInt(issue.reportedTotalTokens);
    const missingTokens = ['unreported', 'invalid_usage', 'unsplittable']
      .reduce((count, reason) => count + (issue.unknownReasons[reason] ?? 0), 0);
    const hasTotal = issue.runsWithTotals === undefined ? missingTokens !== issue.runs : issue.runsWithTotals > 0;
    const tokenCell = el('td', hasTotal ? number.format(tokens) : '—', 'numeric');
    if (tokenCell.textContent !== '—') {
      tokenCell.title = `${number.format(BigInt(issue.reportedInputTokens))} input / ${number.format(BigInt(issue.reportedOutputTokens))} output tokens with directional counts`;
    }
    const coverage = el('td', `${number.format(issue.pricedRuns)} / ${number.format(issue.runs)}`,
      issue.complete ? 'numeric' : 'numeric coverage-partial');
    row.append(name, el('td', cost, 'numeric'), tokenCell, coverage);
    rows.append(row);
  }
  if (!filtered.length) {
    const cell = el('td', rankedIssues.length ? 'No issues match these filters.' : 'No completed runs in this report.', 'empty');
    cell.colSpan = 4;
    const row = el('tr');
    row.append(cell);
    rows.append(row);
  }
  $('rows').replaceChildren(rows);
  $('issue-count').textContent = filtered.length === rankedIssues.length
    ? `${number.format(filtered.length)} ledger ${filtered.length === 1 ? 'entry' : 'entries'}`
    : `${number.format(filtered.length)} of ${number.format(rankedIssues.length)} entries`;
  $('pagination').hidden = filtered.length <= pageSize;
  $('row-range').textContent = `${number.format(start + 1)}–${number.format(end)} of ${number.format(filtered.length)}`;
  $('previous').disabled = page === 0;
  $('next').disabled = end === filtered.length;
}

function updateExceptions() {
  const { groups, unknownCount: count, unattributedRuns: unattributed } = report;
  const headline = count === 0 ? 'No unpriced runs.' : `${number.format(count)} ${count === 1 ? 'run has' : 'runs have'} no cost estimate.`;
  $('exceptions-intro').textContent = headline + (unattributed ? ` ${number.format(unattributed)} ${unattributed === 1 ? 'run is' : 'runs are'} unattributed.` : '');
  const output = document.createDocumentFragment();
  for (const [reason, { count: groupCount, preview }] of groups) {
    const group = el('details', undefined, 'group');
    const summary = el('summary', reasons[reason]);
    summary.append(el('span', number.format(groupCount)));
    const runs = el('ol');
    for (const run of preview) runs.append(el('li', `${issueLabel(run.issue)} · ${run.runId}`));
    if (preview.length < groupCount) runs.append(el('li', `Export to view all ${number.format(groupCount)} runs.`));
    group.append(summary, runs);
    output.append(group);
  }
  $('exceptions-list').replaceChildren(output);
  $('duplicate-detail').hidden = report.duplicateRuns === 0;
  $('duplicate-detail').textContent = `${number.format(report.duplicateRuns)} duplicate ${report.duplicateRuns === 1 ? 'run' : 'runs'} ignored.`;
}

function render(view, source) {
  report = view;
  const priced = report.uniqueRuns - report.unknownCount;
  $('source').textContent = source;
  $('format').textContent = report.source === 'mastra-factory' ? 'Mastra Factory audit' : 'Normalized usage';
  $('known-cost').textContent = priced ? usd(report.estimatedKnownCostUSD) : '—';
  $('cost-detail').textContent = priced ? 'Subtotal for runs with a cost estimate.' : 'No priced runs are available in this report.';
  $('coverage-count').textContent = `${number.format(priced)} of ${number.format(report.uniqueRuns)}`;
  $('coverage-bar').max = report.uniqueRuns || 1;
  $('coverage-bar').value = priced;
  $('coverage-detail').textContent = report.uniqueRuns ? 'Completed runs priced' : 'No completed runs';
  $('audit-notice').hidden = !report.hasMoreAuditEvents;
  const budget = report.workspace?.budget;
  $('budget-summary').hidden = !budget;
  if (budget) {
    $('budget-period').textContent = `${budget.period} UTC`;
    $('budget-cost').textContent = `${usd(budget.knownCostUSD)} of ${usd(budget.limitUSD)} known spend`;
    const state = budget.reached.includes(100) ? 'Budget reached' : budget.reached.length ? 'Warning threshold reached' : 'Below warning threshold';
    const coverage = budget.complete ? 'All imported runs priced.' : 'Pricing coverage is incomplete.';
    $('budget-status').textContent = `${state}. ${coverage}`;
    $('budget-alerts').textContent = budget.alerts.length
      ? `Recorded alerts: ${budget.alerts.map(alert => `${alert.threshold}%`).join(', ')}` : '';
  }
  rankedIssues = report.issues;
  $('search').value = '';
  $('coverage-filter').value = 'all';
  $('export').disabled = false;
  page = 0;
  updateTable();
  updateExceptions();
  $('results').hidden = false;
}

function downloadReport(blob) {
  const url = URL.createObjectURL(blob);
  const link = el('a');
  link.href = url;
  link.download = 'agentledger-report.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function load(source, success, file) {
  pendingWorker?.terminate();
  pendingWorker = undefined;
  const status = $('status');
  delete status.dataset.state;
  status.textContent = file ? 'Analyzing file…' : 'Loading the synthetic demo…';
  function failed(message) {
    status.dataset.state = 'error';
    status.textContent = `Import failed. ${message}`;
  }
  let worker;
  try {
    worker = new Worker('/report-worker.mjs', { type: 'module' });
  } catch {
    failed('This browser could not start the report worker.');
    return;
  }
  pendingWorker = worker;
  worker.addEventListener('error', () => {
    if (pendingWorker === worker) {
      pendingWorker = undefined;
      failed('The report worker failed.');
      worker.terminate();
    } else if (activeWorker === worker) {
      activeWorker = undefined;
      $('export').disabled = true;
      failed('Reload the report to export it.');
    }
  });
  worker.addEventListener('message', ({ data }) => {
    if (data.type === 'export' && activeWorker === worker) {
      $('export').disabled = false;
      downloadReport(data.blob);
    } else if (data.type === 'error' && activeWorker === worker) {
      $('export').disabled = false;
      failed(data.message);
    } else if (pendingWorker === worker) {
      pendingWorker = undefined;
      if (data.type === 'ready') {
        activeWorker?.terminate();
        activeWorker = worker;
        render(data.view, source);
        status.textContent = success;
      } else {
        worker.terminate();
        failed(data.message);
      }
    }
  });
  worker.postMessage({ type: 'load', file });
}

function loadDemo(announce = true) {
  load('Synthetic demo', announce ? 'Synthetic demo loaded.' : '');
}

$('import').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (file) load(file.name, `Imported ${file.name}.`, file);
});
$('demo').addEventListener('click', () => void loadDemo());
for (const id of ['search', 'coverage-filter']) {
  $(id).addEventListener(id === 'search' ? 'input' : 'change', () => {
    page = 0;
    updateTable();
  });
}
$('previous').addEventListener('click', () => { page--; updateTable(); });
$('next').addEventListener('click', () => { page++; updateTable(); });
$('export').addEventListener('click', () => {
  if (!activeWorker) return;
  $('export').disabled = true;
  activeWorker.postMessage({ type: 'export' });
});
loadDemo(false);
