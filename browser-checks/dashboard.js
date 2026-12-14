async page => {
  const expectText = async (target, pattern) => {
    await target.filter({ hasText: pattern }).first().waitFor({ state: 'visible', timeout: 5000 });
  };
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const errors = [];
  const onError = error => errors.push(error.message);
  page.on('pageerror', onError);
  try {
    await page.reload();
    const summary = page.getByRole('region', { name: 'Cost report' });
    const rows = page.locator('#rows tr');
    const search = page.getByRole('searchbox', { name: 'Filter issues' });
    const coverage = page.getByRole('combobox', { name: 'Pricing' });
    await expectText(summary, /Synthetic demo/);
    await expectText(page.locator('#known-cost'), /^\$4\.095$/);
    assert(page.workers().some(worker => worker.url().endsWith('/report-worker.mjs')), 'Report worker should own the calculation');
    assert(await rows.count() === 8, 'Expected eight synthetic issues');

    await page.keyboard.press('Tab');
    assert(await page.getByRole('link', { name: 'AgentLedger home' }).evaluate(node => node === document.activeElement), 'Brand link should be first in the tab order');
    await page.keyboard.press('Tab');
    assert(await page.getByRole('button', { name: 'Import JSON' }).evaluate(node => node === document.activeElement), 'Import should be the first workspace action');
    await search.fill('#1049');
    assert(await rows.count() === 1, 'Search should isolate the selected issue');
    await expectText(rows, /\$2\.075/);
    await search.fill('');
    await coverage.selectOption('incomplete');
    assert(await rows.count() === 4, 'Incomplete coverage filter should return four issues');
    await page.locator('summary').filter({ hasText: 'Shared turn' }).click();
    await expectText(page.locator('#exceptions-list ol:visible'), /demo-12-triage/);
    const downloadReady = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export report' }).click();
    const download = await downloadReady;
    assert(download.suggestedFilename() === 'agentledger-report.json', 'Unexpected report filename');
    assert(await download.failure() === null, 'The report download should complete');

    const upload = (name, value) => page.locator('#file').setInputFiles({
      name, mimeType: 'application/json', buffer: Buffer.from(value),
    });
    const legacy = { prices: { m: { input: '0.001', output: '0' } }, runs: [
      { project: 'demo/local', runId: 'live-1', model: 'm', issue: '42', usageStatus: 'reported', inputTokens: 1, outputTokens: 0 },
    ] };
    await upload('normalized.json', JSON.stringify(legacy));
    await expectText(page.getByRole('status'), /Imported normalized.json/);
    await expectText(page.locator('#known-cost'), '$0.000000001');
    await upload('malformed.json', '{invalid');
    await expectText(page.getByRole('status'), /Import failed/);
    await expectText(summary, 'normalized.json');
    const factory = await (await fetch(new URL('/factory-demo.json', page.url()))).json();
    factory.nextCursor = 'remaining';
    await upload('factory.json', JSON.stringify(factory));
    await expectText(page.locator('#audit-notice'), 'More Factory audit pages');
    await expectText(page.locator('#source'), 'factory.json');

    delete factory.nextCursor;
    await upload('workspace.json', JSON.stringify({ ...factory, workspace: { syncedAt: '2026-01-15T00:00:00.000Z',
      budget: { period: '2026-01', limitUSD: '4.00', warnAt: 80, knownCostUSD: '0.00' } } }));
    const budget = page.getByRole('region', { name: 'Project budget' });
    await expectText(budget, 'Budget reached');
    await expectText(budget, '$4.095 of $4.00 known spend');

    const long = { ...legacy, runs: Array.from({ length: 28 }, (_, i) => ({ ...legacy.runs[0], issue: `issue-${i}`, runId: `run-${i}` })) };
    await upload('many-runs.json', JSON.stringify(long));
    await expectText(page.locator('#row-range'), '1–25 of 28');
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expectText(page.locator('#row-range'), '26–28 of 28');
    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await expectText(page.locator('#row-range'), '1–25 of 28');

    await page.getByRole('button', { name: 'Load demo' }).click();
    await expectText(page.locator('#source'), 'Synthetic demo');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Page overflow at ${width}px`);
      assert(await page.getByRole('button', { name: 'Import JSON' }).evaluate(node => getComputedStyle(node).transitionDuration === '0s'), 'Reduced motion should disable transitions');
    }
    assert(!errors.length, `Browser errors: ${errors.join(', ')}`);
    return 'Dashboard assertions passed at 320, 390, 768, 1024 and 1440 CSS pixels.';
  } finally {
    page.off('pageerror', onError);
  }
}
