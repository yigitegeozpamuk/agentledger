import { analyze } from '/sdk/index.mjs';
import { budgetPolicy, budgetStatus } from '/sdk/budgets.mjs';
import { utcMillis } from '/sdk/time.mjs';

let report;

function workspaceReport(input, result) {
  const { workspace } = input;
  if (result.source !== 'mastra-factory' || !workspace || typeof workspace !== 'object') return result;
  const syncedAt = utcMillis(workspace.syncedAt) === null ? null : workspace.syncedAt;
  let budget = null;
  if (workspace.budget) {
    const { period, alerts } = workspace.budget;
    const policy = budgetPolicy(workspace.budget.limitUSD, workspace.budget.warnAt);
    const monthly = result.period === period ? result : analyze({ ...input, period });
    const status = budgetStatus(policy, period, { ...monthly, complete: monthly.complete && Boolean(syncedAt) });
    const validAlerts = Array.isArray(alerts) ? alerts.flatMap(alert => {
      if (!alert || alert.period !== period || !Number.isInteger(alert.threshold) || alert.threshold < 1 ||
          alert.threshold > 100 || utcMillis(alert.createdAt) === null) return [];
      return [{ threshold: alert.threshold, period, createdAt: alert.createdAt }];
    }) : [];
    budget = { ...status, alerts: validAlerts };
  }
  return { ...result, complete: result.complete && Boolean(syncedAt), workspace: { syncedAt, budget } };
}

function dashboardView(data) {
  const issues = data.issues.map(issue => ({ ...issue, nanos: BigInt(issue.estimatedKnownCostUSD.replace('.', '')) }));
  issues.sort((a, b) => a.nanos === b.nanos ? b.pricedRuns - a.pricedRuns : a.nanos > b.nanos ? -1 : 1);
  const groups = new Map();
  for (const run of data.unknownRuns) {
    if (!groups.has(run.reason)) groups.set(run.reason, { count: 0, preview: [] });
    const group = groups.get(run.reason);
    group.count++;
    if (group.preview.length < 12) group.preview.push(run);
  }
  return {
    source: data.source, uniqueRuns: data.uniqueRuns, duplicateRuns: data.duplicateRuns,
    estimatedKnownCostUSD: data.estimatedKnownCostUSD, unknownCount: data.unknownRuns.length,
    unattributedRuns: data.unattributedRuns ?? issues.reduce((total, issue) => total + (issue.issue === null ? issue.runs : 0), 0),
    hasMoreAuditEvents: data.hasMoreAuditEvents, issues, groups, workspace: data.workspace,
  };
}

self.addEventListener('message', async ({ data }) => {
  try {
    if (data.type === 'export' && report) {
      self.postMessage({ type: 'export', blob: new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }) });
      return;
    }
    if (data.type !== 'load') return;
    let input;
    if (data.file) {
      if (data.file.size > 20 * 1024 * 1024) throw new Error('File exceeds the 20 MiB dashboard limit.');
      input = JSON.parse(await data.file.text());
    } else {
      const response = await fetch('/factory-demo.json');
      if (!response.ok) throw new Error('The demo file is unavailable.');
      input = await response.json();
    }
    report = workspaceReport(input, analyze(input));
    self.postMessage({ type: 'ready', view: dashboardView(report) });
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
});
