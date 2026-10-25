const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || '../artifacts/ui-tools/node_modules/playwright');
const directory = path.join(__dirname, '../artifacts/ui');
fs.mkdirSync(directory, { recursive: true });
const base = process.env.TRAFFIC_HISTORY_PREVIEW_URL || 'http://127.0.0.1:8765/';
const problems = [];

async function ready(page, query = '') {
  await page.goto(base + query);
  await page.waitForFunction(() => window.trafficHistoryPreview?.ready);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.th-card')).borderRadius === '4px');
}
async function noOverflow(page) {
  const result = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth,
    cards: [...document.querySelectorAll('.th-today-card')].map(element => ({ width: element.clientWidth, content: element.scrollWidth })) }));
  assert.ok(result.content <= result.viewport + 1, JSON.stringify(result));
  assert.ok(result.cards.every(card => card.content <= card.width + 1), JSON.stringify(result.cards));
}
async function today(page, device) {
  return page.locator('.th-today-card[data-device="' + device + '"]').innerText();
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
    page.on('pageerror', error => problems.push(error.message));
    await ready(page);
    assert.equal(await page.locator('.th-today-card').count(), 3);
    assert.match(await today(page, 'eth0'), /WAN[\s\S]*8\.89\s*GB/);
    assert.match(await today(page, 'wwand0'), /移动数据[\s\S]*448\.40\s*MB/);
    assert.match(await today(page, 'all'), /9\.34\s*GB/);
    assert.doesNotMatch(await page.locator('.traffic-history').first().innerText(), /4G/);
    assert.ok((await page.locator('.th-card,.th-panel,.th-actions button, .th-controls select').evaluateAll(elements =>
      elements.map(element => parseFloat(getComputedStyle(element).borderTopLeftRadius)))).every(radius => radius <= 4));
    await noOverflow(page);
    await page.screenshot({ path: path.join(directory, 'dashboard-desktop.png') });
    await page.screenshot({ path: path.join(directory, 'dashboard-full.png'), fullPage: true });

    await page.getByRole('combobox', { name: '统计出口' }).selectOption('eth0');
    await page.getByRole('combobox', { name: '日期范围' }).selectOption('7');
    assert.equal(await page.locator('.th-bars .th-day').count(), 7);
    assert.match(await today(page, 'wwand0'), /448\.40\s*MB/);
    assert.doesNotMatch(await page.locator('.th-summary').innerText(), /移动数据/);
    await page.getByRole('combobox', { name: '统计出口' }).focus();
    await page.evaluate(() => window.trafficHistoryPreview.page.refresh(false));
    assert.equal(await page.evaluate(() => document.activeElement === window.trafficHistoryPreview.page.scope), true, 'polling preserves filter focus');
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.locator('.th-settings select').nth(0).selectOption('binary');
    await page.locator('.th-settings select').nth(1).selectOption('10');
    await page.screenshot({ path: path.join(directory, 'dashboard-settings.png') });
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.match(await today(page, 'eth0'), /8\.28\s*GiB/);
    assert.match(await page.locator('.th-live').innerText(), /每 10 秒采样/);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出 CSV' }).click();
    const download = await downloadPromise;
    await download.saveAs(path.join(directory, 'filtered-export.csv'));
    const csv = fs.readFileSync(path.join(directory, 'filtered-export.csv'), 'utf8');
    assert.match(csv, /WAN \[eth0\]/); assert.doesNotMatch(csv, /wwand0/);
    assert.match(csv, /7800000000/);
    await page.getByRole('button', { name: '设置', exact: true }).click();
    await page.locator('.th-settings select').nth(0).selectOption('decimal');
    await page.getByRole('button', { name: '保存设置' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    const date = await page.evaluate(() => window.trafficHistoryPreview.current);
    const oldCsv = `日期,4G 下载（字节）,4G 上传（字节）,合计下载（字节）,合计上传（字节）\r\n${date},1000000000,100000000,1000000000,100000000\r\n`;
    const upload = async () => {
      await page.getByRole('button', { name: '导入 CSV' }).click();
      await page.locator('input[type="file"]').setInputFiles({ name: 'old-mobile.csv', mimeType: 'text/csv', buffer: Buffer.from(oldCsv) });
      await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(button => button.textContent === '导入并叠加').disabled);
    };
    await upload();
    assert.match(await page.getByRole('dialog').innerText(), /1 条与现有网卡日期重叠/);
    await page.screenshot({ path: path.join(directory, 'dashboard-import.png') });
    await page.getByRole('button', { name: '导入并叠加' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => !window.trafficHistoryPreview.page.busy);
    assert.match(await today(page, 'wwand0'), /1\.55\s*GB/);
    await upload();
    await page.getByRole('button', { name: '导入并叠加' }).click();
    await page.getByRole('alert').filter({ hasText: '已阻止重复叠加' }).waitFor();
    await page.getByRole('button', { name: '取消', exact: true }).click();

    await ready(page, '?theme=dark');
    await noOverflow(page);
    await page.screenshot({ path: path.join(directory, 'dashboard-dark.png') });
    await ready(page, '?case=missing');
    assert.match(await today(page, 'wwand0'), /暂无记录[\s\S]*—/);
    assert.doesNotMatch(await today(page, 'wwand0'), /0 B/);
    assert.match(await page.locator('.th-live-item[data-device="wwand0"]').innerText(), /网卡当前不在线/);
    await page.screenshot({ path: path.join(directory, 'dashboard-missing.png') });
    await ready(page, '?case=zero');
    assert.match(await today(page, 'wwand0'), /今日已记录[\s\S]*0\s*B/);
    await ready(page, '?case=empty');
    assert.equal(await page.getByRole('button', { name: '导出 CSV' }).isDisabled(), true);
    assert.equal(await page.locator('.th-today-card').count(), 3);
    assert.match(await today(page, 'wwand0'), /暂无记录/);

    await page.setViewportSize({ width: 390, height: 1000 });
    await ready(page);
    await noOverflow(page);
    const mobileActions = await page.locator('.th-actions button').evaluateAll(elements => elements.map(element => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width };
    }));
    assert.equal(mobileActions[0].y, mobileActions[1].y, 'mobile actions share the first row');
    assert.equal(mobileActions[2].y, mobileActions[3].y, 'mobile actions share the second row');
    assert.ok(mobileActions[2].y > mobileActions[0].y);
    assert.ok(mobileActions.every(action => Math.abs(action.width - mobileActions[0].width) <= 1));
    await page.screenshot({ path: path.join(directory, 'dashboard-mobile.png') });
    await page.screenshot({ path: path.join(directory, 'dashboard-mobile-full.png'), fullPage: true });
    await page.getByRole('combobox', { name: '统计出口' }).selectOption('wwand0');
    assert.match(await today(page, 'eth0'), /8\.89\s*GB/);
    assert.equal(await page.locator('.th-today-card').count(), 3);
    await noOverflow(page);
    await page.setViewportSize({ width: 320, height: 844 });
    await ready(page, '?case=missing');
    await noOverflow(page);
    const tableScroll = await page.locator('.th-table-scroll').first().evaluate(element => { element.scrollLeft = 220; return element.scrollLeft; });
    assert.ok(tableScroll > 0);
    await page.evaluate(() => window.trafficHistoryPreview.page.refresh(false));
    assert.equal(await page.locator('.th-table-scroll').first().evaluate(element => element.scrollLeft), tableScroll, 'polling preserves table scroll');
    await page.screenshot({ path: path.join(directory, 'dashboard-mobile-320.png') });
    await page.getByRole('button', { name: '设置', exact: true }).click();
    assert.ok(await page.getByRole('dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'settings fit narrow screens');
    await page.screenshot({ path: path.join(directory, 'dashboard-settings-mobile.png') });
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '导入 CSV' }).click();
    assert.ok(await page.getByRole('dialog').evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'import fits narrow screens');
    assert.ok(await page.locator('.th-import').evaluate(element => {
      const panel = element.getBoundingClientRect();
      const picker = element.querySelector('input[type="file"]').getBoundingClientRect();
      return picker.left >= panel.left && picker.right <= panel.right;
    }), 'file picker stays inside the import panel');
    await page.screenshot({ path: path.join(directory, 'dashboard-import-mobile.png') });
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 1000 });
    await ready(page, '?theme=dark');
    await noOverflow(page);
    await page.screenshot({ path: path.join(directory, 'dashboard-dark-mobile.png') });
    await page.setViewportSize({ width: 820, height: 1100 });
    await ready(page);
    await noOverflow(page);
    await page.screenshot({ path: path.join(directory, 'dashboard-tablet.png') });
    assert.deepEqual(problems, []);
    const report = { browser: await browser.version(), viewports: [1440, 820, 390, 320],
      passed: ['today WAN/mobile split', 'legacy labels', '4px radii', 'history filtering', 'settings/units', 'scoped CSV export',
        'legacy CSV import/duplicate protection', 'missing/zero/empty states', 'dark theme', 'no horizontal page overflow', 'mobile action grid and narrow dialogs', 'filter focus and table scroll survive polling'] };
    fs.writeFileSync(path.join(directory, 'browser-verification.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
