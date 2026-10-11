const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources', file), 'utf8');
const history = new Function('baseclass', read('traffic-history/core.js'))({ extend: value => value });
function E(tag, attributes = {}, children = []) {
  const element = { tag, ...attributes, children: [].concat(children).flat(), isConnected: true,
    replaceChildren(...items) { this.children = items.flat(); },
    appendChild(child) { this.children.push(child); },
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
let pending, modal, tick = 0, failed = false;
const calls = [], timers = new Map();
const rpc = { declare: ({ method }) => async (...args) => {
  calls.push({ method, args });
  assert.equal(args[0], 'traffic_history', 'settings must only touch this plugin');
  if (method === 'set') { assert.equal(args[1], 'main'); pending = args[2]; }
  if (method === 'commit') stored = { ...stored, ...pending };
  return {};
} };
const uci = { load: async () => {}, unload: () => {}, get: () => stored,
  sections: () => [{ device: 'eth0', label: 'WAN' }] };
const backend = { exec: async () => {
  if (failed) throw new Error('backend unavailable');
  tick++;
  const date = history.today('Asia/Shanghai').split('-').map(Number);
  return { code: 0, stdout: JSON.stringify({
    history: { jsonversion: '2', interfaces: [{ name: 'eth0', created: { timestamp: 1791700666 }, updated: { timestamp: 1791701400 },
      traffic: { total: { rx: 1000000000, tx: 2000000000 }, day: [{ date: { year: date[0], month: date[1], day: date[2] }, rx: 1000000000, tx: 2000000000 }] } }] },
    live: { boot_id: 'boot-a', uptime: 100 + tick * 5, interfaces: [{ name: 'eth0', available: true, rx: 1000000000 + tick * 5000, tx: 2000000000 + tick * 10000 }] }
  }) };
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
  assert.doesNotMatch(text(page.content), /实时流量 · 每/);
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
  reopened.root.isConnected = false; reopened.pollFunction();
  assert.equal(timers.has(reopened.pollFunction), false, 'stop polling after leaving page');
  console.log('View rendering, live refresh, scoped settings persistence, units, reopened preferences, and error recovery checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
