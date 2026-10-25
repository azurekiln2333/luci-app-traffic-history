#!/usr/bin/env node
// Local preview of the real LuCI view and stylesheet, with clearly marked sample data.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const resources = path.join(project, 'htdocs/luci-static/resources');
const literal = value => JSON.stringify(value).replace(/</g, '\\u003c');

async function boot(coreSource, viewSource) {
  const query = new URLSearchParams(location.search);
  if (query.get('theme') === 'dark') {
    document.body.classList.add('dark');
    document.documentElement.setAttribute('data-darkmode', 'true');
  }
  function E(tag, attributes = {}, children = []) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (typeof value === 'function') element.addEventListener(key, value);
      else if (['value', 'disabled', 'selected'].includes(key)) element[key] = value;
      else if (value != null) element.setAttribute(key, String(value));
    }
    for (const child of [children].flat(Infinity)) {
      if (child != null && child !== false) element.append(child instanceof Node ? child : String(child));
    }
    return element;
  }
  const history = new Function('baseclass', coreSource)({ extend: value => value });
  let settings = { unit: 'decimal', refresh_interval: '5', default_period: '30', show_live: '1', timezone: 'Asia/Shanghai' };
  let pending, sample = 0, chunks = [], imported = [], receipts = new Set();
  const devices = [{ device: 'eth0', label: 'WAN' }, { device: 'wwand0', label: '4G' }];
  const now = Math.floor(Date.now() / 1000), current = history.today('Asia/Shanghai');
  const list = devices.map((device, deviceIndex) => {
    const day = Array.from({ length: 35 }, (_, index) => {
      const key = history.shiftDay(current, -index).split('-').map(Number);
      const rx = deviceIndex ? Math.round((0.38 + index % 6 * 0.17) * 1e9) : Math.round((7.8 + index % 9 * 1.4) * 1e9);
      return { date: { year: key[0], month: key[1], day: key[2] }, rx, tx: Math.round(rx * (deviceIndex ? 0.18 : 0.14)) };
    });
    if (deviceIndex && query.get('case') === 'missing') day.shift();
    if (deviceIndex && query.get('case') === 'zero') day[0].rx = day[0].tx = 0;
    if (query.get('case') === 'empty') day.length = 0;
    return { name: device.device, created: { timestamp: now - 35 * 86400 }, updated: { timestamp: now },
      traffic: { day, total: day.reduce((sum, row) => ({ rx: sum.rx + row.rx, tx: sum.tx + row.tx }), { rx: 0, tx: 0 }) } };
  });
  const backend = {
    exec_direct: async () => ({ history: { jsonversion: '2', interfaces: list }, imported: { updated: now, records: imported },
      live: { boot_id: 'preview-boot', uptime: 1000 + ++sample * 5, interfaces: devices.map((device, index) => ({
        name: device.device, available: !(index && query.get('case') === 'missing'),
        rx: (index ? 68e9 : 1.64e12) + sample * 5 * (index ? 870000 : 6450000),
        tx: (index ? 14e9 : 240e9) + sample * 5 * (index ? 120000 : 1120000)
      })) } }),
    exec: async (command, args) => {
      if (args[0] === 'begin') { chunks = []; return { code: 0, stdout: 'traffic-history-import.preview1' }; }
      if (args[0] === 'append') chunks[Number(args[2])] = args[3];
      if (args[0] === 'commit') {
        const fingerprint = chunks.join('');
        if (receipts.has(fingerprint)) return { code: 1, stderr: 'This CSV data has already been imported' };
        receipts.add(fingerprint);
        for (const line of fingerprint.trim().split('\n')) {
          const [date, device, rx, tx] = line.split('\t');
          const old = imported.find(row => row.date === date && row.device === device);
          if (old) { old.rx += Number(rx); old.tx += Number(tx); }
          else imported.push({ date, device, rx: Number(rx), tx: Number(tx) });
        }
      }
      return { code: 0, stdout: '' };
    }
  };
  const uci = { load: async () => {}, unload: () => {}, sections: () => devices, get: () => settings };
  const rpc = { declare: ({ method }) => async (...args) => {
    if (method === 'set') pending = args[2];
    if (method === 'commit') settings = { ...settings, ...pending };
  } };
  const ui = {
    showModal: (title, content) => {
      ui.hideModal();
      const dialog = E('div', { class: 'preview-dialog', role: 'dialog', 'aria-label': title }, [E('h3', {}, title), ...content]);
      document.body.append(E('div', { class: 'preview-overlay' }, dialog));
    },
    hideModal: () => document.querySelector('.preview-overlay')?.remove(),
    addNotification: (title, message) => { document.getElementById('preview-message').textContent = message.textContent; }
  };
  const definition = new Function('view', 'fs', 'uci', 'poll', 'ui', 'rpc', 'history', 'E', 'document', 'L', viewSource)(
    { extend: value => value }, backend, uci, { add() {}, remove() {} }, ui, rpc, history, E, document,
    { resource: value => '/resources/' + value });
  const page = Object.create(definition);
  document.getElementById('maincontent').append(page.render(await page.load()));
  await page.refresh(false);
  window.trafficHistoryPreview = { page, history, current, ready: true };
}

function html() {
  const core = fs.readFileSync(path.join(resources, 'traffic-history/core.js'), 'utf8');
  const view = fs.readFileSync(path.join(resources, 'view/status/traffic_history.js'), 'utf8');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>每日流量 · 本地界面预览</title><link rel="stylesheet" href="/luci-bootstrap.css"><style>
*{box-sizing:border-box}body{margin:0;padding:0;background:#fff;color:#263143;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
.preview-app-header{position:static;display:flex;align-items:center;gap:28px;flex-shrink:0;width:100%;height:54px;margin:0;padding:0 30px;border-bottom:1px solid #e5e8ed;background:#f8f9fb;color:inherit}
.preview-app-header strong{font-size:16px;letter-spacing:-.02em}.preview-app-header span{font-size:12px;color:#667085}.preview-app-header small{margin-left:auto;color:#7d8795;font-size:11px}
.preview-main{width:100%;min-width:0;max-width:1280px;margin:0 auto;padding:30px 28px 36px}.preview-dialog{background:#fff;color:inherit;max-height:85vh;overflow-y:auto;margin:7vh auto 0;padding:24px;width:640px;max-width:calc(100% - 32px);border-radius:4px}
.preview-dialog>h3{margin:0 0 20px;font-size:18px}.preview-dialog>p{font-size:13px;line-height:1.7}.preview-overlay{position:fixed;z-index:5000;inset:0;background:#0006}
#preview-message{position:fixed;right:20px;bottom:20px;font-size:12px;background:#edf6f3;color:#286651;padding:8px 12px;border-radius:4px;z-index:6000}#preview-message:empty{display:none}
body.dark{background:#191f29;color:#dce3ef}.dark .preview-app-header{background:#161b24;border-color:#343c48}.dark .preview-app-header span,.dark .preview-app-header small{color:#a8b3c5}
.dark .preview-dialog{background:#222a36}.dark input,.dark select{background-color:#222a36;color:#dce3ef;border-color:#465162}.dark .cbi-button{background:#263143;color:#dce3ef;border-color:#465162}
@media(max-width:760px){.preview-app-header{height:48px;padding:0 16px;gap:16px}.preview-app-header span{display:none}.preview-app-header small{font-size:10px}.preview-main{padding:22px 16px}}
</style></head><body><header class="preview-app-header"><strong>OpenWrt</strong><span>状态 / 每日流量</span><small>本地界面预览 · 示例数据</small></header>
<main id="maincontent" class="preview-main"></main><div id="preview-message" role="status"></div>
<script>(${boot.toString()})(${literal(core)},${literal(view)}).catch(error=>{document.getElementById('maincontent').textContent=error.stack;console.error(error)});</script></body></html>`;
}

const files = new Map([
  ['/resources/traffic-history/style.css', path.join(resources, 'traffic-history/style.css')],
  ['/luci-bootstrap.css', path.join(project, 'artifacts/ui/luci-bootstrap.css')]
]);
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  response.setHeader('Cache-Control', 'no-store');
  if (pathname === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(html()); }
  else if (files.has(pathname) && fs.existsSync(files.get(pathname))) {
    response.setHeader('Content-Type', 'text/css; charset=utf-8'); response.end(fs.readFileSync(files.get(pathname)));
  } else if (pathname === '/favicon.ico' || pathname === '/luci-bootstrap.css') { response.statusCode = 204; response.end(); }
  else { response.statusCode = 404; response.end(); }
});
server.listen(Number(process.argv[2] ?? 8765), '127.0.0.1', () => console.log(`Local UI preview: http://127.0.0.1:${server.address().port}`));
