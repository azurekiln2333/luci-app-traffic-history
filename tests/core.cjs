const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources/traffic-history/core.js'), 'utf8');
const core = new Function('baseclass', source)({ extend: value => value });
const iface = (name, day, rx, tx) => ({ name, created: { timestamp: 100 }, updated: { timestamp: 200 }, traffic: { total: { rx, tx }, day } });
const day = (year, month, d, rx, tx) => ({ date: { year, month, day: d }, rx, tx });
const payload = { jsonversion: '2', interfaces: [
  iface('eth0', [day(2026, 10, 10, 1024, 100), day(2026, 10, 11, 2048, 200)], 3072, 300),
  iface('wwand0', [day(2026, 10, 11, 500, 50)], 500, 50),
  iface('br-lan', [day(2026, 10, 11, 999999, 999999)], 999999, 999999),
] };
const model = core.normalize(payload, [{ device: 'eth0', label: 'WAN' }, { device: 'wwand0', label: '4G' }, { device: 'eth0' }]);
assert.equal(model.interfaces.length, 2, 'do not double-count duplicate devices');
assert.equal(model.rows[0].date, '2026-10-11');
assert.deepEqual(core.sum(model.rows, ['eth0', 'wwand0']), { rx: 3572, tx: 350 });
assert.deepEqual(core.total(model.rows[1], ['wwand0']), { rx: 0, tx: 0, available: false }, 'unknown days stay unknown');
assert.equal(core.today('Asia/Shanghai', new Date('2026-10-10T16:05:00Z')), '2026-10-11', 'router timezone midnight');
assert.equal(core.shiftDay('2024-03-01', -1), '2024-02-29', 'leap-year boundary');
assert.equal(core.shiftDay('2026-01-01', -1), '2025-12-31', 'year boundary');
assert.equal(core.range(model.rows, '1', '2026-10-11').length, 1);
assert.equal(core.range(model.rows, 'all', '2026-10-10').length, 1, 'exclude future records');
assert.equal(core.format(1024), '1.00 KiB');
assert.equal(core.format(1000000000, 'decimal'), '1.00 GB');
assert.equal(core.format(1073741824, 'binary'), '1.00 GiB');
assert.equal(core.format(1073741824, 'decimal'), '1.07 GB');
assert.deepEqual(core.preferences({ unit: 'binary', refresh_interval: '10', default_period: '7', show_live: '0' }),
  { unit: 'binary', refresh: 10, period: '7', showLive: false, timezone: 'Asia/Shanghai' });
assert.equal(core.preferences({ refresh_interval: '0', timezone: 'broken' }).refresh, 5);
assert.equal(core.preferences({ timezone: 'broken' }).timezone, 'Asia/Shanghai');
const live = (uptime, rx, tx, boot = 'boot-a') => ({ uptime, boot_id: boot, interfaces: [{ name: 'eth0', available: true, rx, tx }] });
assert.deepEqual(core.rates(live(10, 100, 200), live(15, 600, 1200)), { eth0: { rx: 100, tx: 200 } });
assert.deepEqual(core.rates(live(10, 100, 200), live(15, 100, 200)), { eth0: { rx: 0, tx: 0 } });
assert.deepEqual(core.rates(live(10, 100, 200), live(15, 1, 2)), {}, 'interface resets must not create negative rates');
assert.deepEqual(core.rates(live(10, 100, 200), live(15, 600, 1200, 'boot-b')), {}, 'router reboot must not create a rate spike');
assert.deepEqual(core.rates(live(10, 100, 200), live(10, 600, 1200)), {}, 'avoid division by zero');
assert.match(core.csv(model.rows, model.interfaces), /"2026-10-10","1024","100","","","1024","100"/);
assert.ok(core.csv(model.rows, model.interfaces).startsWith('\ufeff'), 'Excel-compatible UTF-8 BOM');
assert.throws(() => core.normalize({ jsonversion: '1', interfaces: [] }, []));
assert.throws(() => core.normalize({ jsonversion: '2', interfaces: [iface('eth0', [day(2026, 2, 30, 1, 0)], 1, 0)] }, [{ device: 'eth0' }]));
assert.throws(() => core.normalize({ jsonversion: '2', interfaces: [iface('eth0', [], -1, 0)] }, [{ device: 'eth0' }]));
console.log('Aggregation, missing records, timezone, CSV, units, settings validation, and live-rate checks passed');
