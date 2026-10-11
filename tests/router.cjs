const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources/traffic-history/core.js'), 'utf8');
const core = new Function('baseclass', source)({ extend: value => value });
const directory = process.argv[2];
assert.ok(directory, 'Usage: node tests/router.cjs SNAPSHOT_DIRECTORY');
const settings = [{ device: 'eth0', label: 'WAN' }, { device: 'wwand0', label: '4G' }];
const read = phase => {
  const data = JSON.parse(fs.readFileSync(path.join(directory, `traffic-history-${phase}.json`), 'utf8'));
  return core.normalize(data.history || data, settings);
};
const before = read('before'), stopped = read('stopped'), after = read('after'), later = read('later');
for (const setting of settings) {
  const get = model => model.interfaces.find(i => i.device === setting.device);
  const b = get(before), s = get(stopped), a = get(after), l = get(later);
  assert.ok(b.available && s.available && a.available && l.available, `${setting.device}: missing interface`);
  assert.ok(s.rx >= b.rx && s.tx >= b.tx, `${setting.device}: stop lost pending counts`);
  assert.equal(a.rx, s.rx, `${setting.device}: restart reset downloads`);
  assert.equal(a.tx, s.tx, `${setting.device}: restart reset uploads`);
  assert.equal(a.created, b.created, `${setting.device}: restart reset monitoring start time`);
  assert.ok(l.rx >= a.rx && l.tx >= a.tx, `${setting.device}: subsequent save reduced totals`);
  assert.ok(l.rx + l.tx > a.rx + a.tx, `${setting.device}: no subsequent traffic recorded`);
  assert.ok(l.updated > a.updated, `${setting.device}: no subsequent database update`);
  console.log(`${setting.device}: retained ${a.rx + a.tx} bytes, later ${l.rx + l.tx} bytes`);
}
assert.deepEqual(after.rows, stopped.rows, 'restart changed persisted daily history');
console.log('Real router JSON, graceful-save, service-restart retention, and continued recording checks passed');
