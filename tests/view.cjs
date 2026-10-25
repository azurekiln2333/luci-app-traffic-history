const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources', file), 'utf8');
const history = new Function('baseclass', read('traffic-history/core.js'))({ extend: value => value });
function E(tag, attributes = {}, children = []) {
  const element = { tag, ...attributes, children: [].concat(children).flat(), isConnected: true,
    replaceChildren(...items) { this.children = items.flat(); },
    appendChild(child) { this.children.push(child); },
    querySelectorAll(selector) { return nodes(this).filter(n => selector.startsWith('.') && (n.class || '').split(' ').includes(selector.slice(1))); },
    querySelector(selector) { return nodes(this).find(n => selector.startsWith('.') && (n.class || '').split(' ').includes(selector.slice(1))) || null; }
  };
  if (tag === 'select') element.value = String(element.children.find(n => n.selected)?.value ?? element.children[0]?.value ?? '');
  return element;
}
function nodes(element) {
  if (typeof element !== 'object' || element === null) return [];
  return [element, ...element.children.flatMap(nodes)];
}
function text(element) {
  return typeof element !== 'object' ? String(element ?? '') : element.children.map(text).join(' ');
}
let stored = { unit: 'decimal', refresh_interval: '5', default_period: '30', show_live: '1', timezone: 'Asia/Shanghai' };
let pending, modal, tick = 0, failed = false, imported, failImport = false;
const importCalls = [], uploadChunks = [];
const calls = [], timers = new Map();
const rpc = { declare: ({ method }) => async (...args) => {
  calls.push({ method, args });
  assert.equal(args[0], 'traffic_history', 'settings must only touch this plugin');
  if (method === 'set') { assert.equal(args[1], 'main'); pending = args[2]; }
  if (method === 'commit') stored = { ...stored, ...pending };
  return {};
} };
const uci = { load: async () => {}, unload: () => {}, get: () => stored,
  sections: () => [{ device: 'eth0', label: 'WAN' }, { device: 'wwand0', label: '4G' }] };
const backend = { exec: async (command, args) => {
  assert.equal(command, '/usr/libexec/traffic-history-import');
  importCalls.push(args[0]);
  if (failImport && args[0] === 'commit') return { code: 1, stderr: 'This CSV data has already been imported; refusing to add it twice' };
  if (args[0] === 'begin') { uploadChunks.length = 0; return { code: 0, stdout: 'traffic-history-import.ABC12345\n' }; }
  if (args[0] === 'append') uploadChunks.push(args[3]);
  if (args[0] === 'commit') imported = { updated: 1792843200, records: uploadChunks.join('').trim().split('\n').map(line => {
    const [date, device, rx, tx] = line.split('\t'); return { date, device, rx: Number(rx), tx: Number(tx) };
  }) };
  return { code: 0, stdout: '' };
}, exec_direct: async (command, args, type) => {
  assert.equal(command, '/usr/libexec/traffic-history-json'); assert.equal(type, 'json');
  if (failed) throw new Error('backend unavailable');
  tick++;
  const date = history.today('Asia/Shanghai').split('-').map(Number);
  const yesterday = history.shiftDay(history.today('Asia/Shanghai'), -1).split('-').map(Number);
  const day = (key, rx, tx) => ({ date: { year: key[0], month: key[1], day: key[2] }, rx, tx });
  return {
    history: { jsonversion: '2', interfaces: [{ name: 'eth0', created: { timestamp: 1791700666 }, updated: { timestamp: 1791701400 },
      traffic: { total: { rx: 10000000000, tx: 20000000000 }, day: [day(date, 1000000000, 2000000000), day(yesterday, 9000000000, 18000000000)] } },
      { name: 'wwand0', created: { timestamp: 1791700666 }, updated: { timestamp: 1791701400 },
        traffic: { total: { rx: 5000000000, tx: 2000000000 }, day: [day(date, 300000000, 100000000), day(yesterday, 4700000000, 1900000000)] } }] },
    live: { boot_id: 'boot-a', uptime: 100 + tick * 5, interfaces: [{ name: 'eth0', available: true, rx: 1000000000 + tick * 5000, tx: 2000000000 + tick * 10000 }] }, imported
  };
} };
const poll = { add: (fn, interval) => timers.set(fn, interval), remove: fn => timers.delete(fn) };
const ui = { showModal: (title, content) => { modal = E('div', {}, content); }, hideModal: () => { modal = null; }, addNotification: () => {} };
const document = { head: E('head'), querySelector: () => null };
const definition = new Function('view', 'fs', 'uci', 'poll', 'ui', 'rpc', 'history', 'E', 'document', 'L', read('view/status/traffic_history.js'))(
  { extend: value => value }, backend, uci, poll, ui, rpc, history, E, document, { resource: value => value });
(async () => {
  const page = Object.create(definition);
  page.render(await page.load());
  assert.match(text(page.root), /3\.00 GB/);
  const todaySection = nodes(page.root).find(n => n.class === 'th-today');
  const todayCard = device => nodes(todaySection).find(n => n.tag === 'article' && n['data-device'] === device);
  assert.match(text(todayCard('all')), /3\.40 GB/);
  assert.match(text(todayCard('eth0')), /WAN eth0.*3\.00 GB/);
  assert.match(text(todayCard('wwand0')), /移动数据 wwand0.*400\.00 MB/);
  assert.doesNotMatch(text(todaySection), /30\.00 GB|7\.00 GB/, 'today uses daily values, not lifetime interface totals');
  assert.doesNotMatch(text(page.root), /4G/, 'the visible page must use the new mobile-data label');
  page.scope.value = 'eth0'; page.scope.change();
  const filteredToday = nodes(page.root).find(n => n.class === 'th-today');
  assert.match(text(filteredToday), /移动数据.*400\.00 MB/, 'history filtering keeps both today interfaces visible');
  assert.doesNotMatch(text(nodes(page.root).find(n => n.class === 'th-summary')), /移动数据/, 'history summary follows the selected interface');
  page.scope.value = 'all'; page.scope.change();
  assert.match(text(page.root), /采样中/);
  assert.equal(timers.get(page.pollFunction), 5);
  await page.refresh(false);
  assert.match(text(page.root), /1\.00 kB\/s/);
  assert.match(text(page.root), /2\.00 kB\/s/);
  page.settings();
  const controls = nodes(modal).filter(n => n.tag === 'select');
  controls[0].value = 'binary'; controls[1].value = '10'; controls[2].value = '7'; controls[3].value = '0';
  const save = nodes(modal).find(n => n.tag === 'button' && text(n) === '保存设置');
  await save.click();
  assert.equal(modal, null);
  assert.deepEqual(calls.map(c => c.method), ['set', 'commit']);
  assert.equal(stored.unit, 'binary'); assert.equal(stored.refresh_interval, '10');
  assert.equal(timers.get(page.pollFunction), 10);
  assert.match(text(page.root), /2\.79 GiB/);
  assert.equal(nodes(page.content).some(n => (n.class || '').split(' ').includes('th-live')), false);
  const reopened = Object.create(definition);
  reopened.render(await reopened.load());
  assert.equal(reopened.period, '7'); assert.equal(timers.get(reopened.pollFunction), 10);
  assert.match(text(reopened.root), /2\.79 GiB/);
  const last = reopened.data.model;
  failed = true; await reopened.refresh(false);
  assert.equal(reopened.data.model, last, 'refresh failure must preserve last valid records');
  assert.match(reopened.notice.textContent, /刷新失败/);
  failed = false; await reopened.refresh(false);
  assert.equal(reopened.notice.textContent, '');
  reopened.importCsv();
  const fileInput = nodes(modal).find(n => n.type === 'file');
  const apply = nodes(modal).find(n => n.tag === 'button' && text(n) === '导入并叠加');
  assert.equal(apply.disabled, true);
  fileInput.files = [{ size: 100, text: async () => history.csv([{ date: history.today('Asia/Shanghai'), interfaces: { eth0: { rx: 1000000000, tx: 0 } } }], [{ device: 'eth0', label: 'WAN' }]) }];
  await fileInput.change(); assert.equal(apply.disabled, false);
  assert.match(nodes(modal).find(n => n.role === 'status').textContent, /1 条与现有网卡日期重叠/);
  await apply.click();
  assert.equal(modal, null); assert.deepEqual(importCalls, ['begin', 'append', 'commit']);
  assert.equal(reopened.data.model.interfaces[0].rx, 11000000000);
  assert.match(text(nodes(reopened.root).find(n => n.class === 'th-today')), /3\.73 GiB/, 'today includes imported daily bytes');
  assert.match(text(reopened.root), /包含导入的历史流量/);
  await reopened.refresh(false);
  assert.equal(reopened.data.model.interfaces[0].rx, 11000000000, 'polling must not add imported counts twice');
  reopened.importCsv();
  const retryInput = nodes(modal).find(n => n.type === 'file'); retryInput.files = fileInput.files;
  await retryInput.change();
  failImport = true;
  await nodes(modal).find(n => n.tag === 'button' && text(n) === '导入并叠加').click();
  assert.match(nodes(modal).find(n => n.role === 'alert').textContent, /已阻止重复叠加/);
  assert.equal(importCalls.at(-1), 'abort');
  assert.equal(reopened.importing, false);
  assert.equal(reopened.data.model.interfaces[0].rx, 11000000000, 'failed import preserves current history');
  const missing = await page.load();
  delete missing.model.rows.find(row => row.date === history.today('Asia/Shanghai')).interfaces.wwand0;
  const missingPage = Object.create(definition); missingPage.render(missing);
  const missingCard = nodes(missingPage.root).find(n => n.tag === 'article' && n['data-device'] === 'wwand0');
  assert.match(text(missingCard), /暂无记录.*—/);
  assert.doesNotMatch(text(missingCard), /0 B/, 'missing daily data must stay unknown');
  missing.model.rows.find(row => row.date === history.today('Asia/Shanghai')).interfaces.wwand0 = { rx: 0, tx: 0 };
  missingPage.paint();
  const zeroCard = nodes(missingPage.root).find(n => n.tag === 'article' && n['data-device'] === 'wwand0');
  assert.match(text(zeroCard), /今日已记录.*0 B/, 'a real zero is distinct from a missing record');
  reopened.root.isConnected = false; reopened.pollFunction();
  assert.equal(timers.has(reopened.pollFunction), false, 'stop polling after leaving page');
  console.log('Today WAN/mobile breakdown, legacy labels, missing/zero daily data, history filtering, settings, polling and CSV import checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
