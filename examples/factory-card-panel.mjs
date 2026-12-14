import { summarizeFactory } from '../sdk/index.mjs';

// Call on the Factory host after resolving the viewer. Keep ledger data and audit credentials server-side.
export async function readFactoryCardCost({ viewer, orgId, factoryProjectId, workItemId, period }, { canReadCard, loadProjectInput }) {
  const card = { orgId, factoryProjectId, workItemId };
  if (!viewer || ![orgId, factoryProjectId, workItemId].every(value => typeof value === 'string' && value.trim()) ||
      await canReadCard(viewer, card) !== true) return null;
  const input = await loadProjectInput({ orgId, factoryProjectId });
  if (input?.scope?.orgId !== orgId || input.scope.factoryProjectId !== factoryProjectId ||
      input.events.some(event => (event.orgId !== undefined && event.orgId !== orgId) ||
        (event.factoryProjectId !== undefined && event.factoryProjectId !== factoryProjectId))) {
    throw new Error('Ledger data does not belong to the requested Factory project');
  }
  const report = summarizeFactory({ ...input, workItemId, period });
  const pricedRuns = report.uniqueRuns - report.unknownRuns.length;
  return {
    estimatedKnownCostUSD: pricedRuns > 0 ? report.estimatedKnownCostUSD : null,
    pricedRuns, runs: report.uniqueRuns, complete: report.complete && Boolean(input.workspace?.syncedAt),
    syncedAt: input.workspace?.syncedAt ?? null,
  };
}

// Mount the viewer-authorized response in a host-provided card slot or extension. No audit payload is required.
export function renderFactoryCardCost(container, summary) {
  const document = container.ownerDocument;
  const heading = document.createElement('h3');
  heading.textContent = 'AgentLedger cost estimate';
  const details = document.createElement('p');
  if (!summary?.syncedAt) details.textContent = 'Cost coverage is unavailable.';
  else if (summary.runs === 0) details.textContent = 'No audited completed runs.';
  else if (summary.estimatedKnownCostUSD === null) details.textContent = `${summary.runs} audited runs. No runs priced.`;
  else details.textContent = `$${summary.estimatedKnownCostUSD} known USD · ${summary.pricedRuns} of ${summary.runs} runs priced`;
  container.replaceChildren(heading, details);
}
