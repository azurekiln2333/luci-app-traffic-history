'use strict';
'require baseclass';

function bytes(value) {
	var n = Number(value);
	if (!Number.isSafeInteger(n) || n < 0)
		throw new Error('流量数据包含无效的字节计数');
	return n;
}

function dateKey(date) {
	var y = Number(date.year), m = Number(date.month), d = Number(date.day);
	var value = new Date(Date.UTC(y, m - 1, d));
	if (value.getUTCFullYear() !== y || value.getUTCMonth() + 1 !== m || value.getUTCDate() !== d)
		throw new Error('流量数据包含无效的日期');
	return String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

function today(timezone, now) {
	var parts = new Intl.DateTimeFormat('en-US', {
		timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
	}).formatToParts(now || new Date());
	var values = {};
	parts.forEach(function(p) { values[p.type] = p.value; });
	return values.year + '-' + values.month + '-' + values.day;
}

function shiftDay(key, offset) {
	var d = new Date(key + 'T00:00:00Z');
	d.setUTCDate(d.getUTCDate() + offset);
	return d.toISOString().slice(0, 10);
}

function normalize(payload, configured) {
	if (String(payload.jsonversion) !== '2' || !Array.isArray(payload.interfaces))
		throw new Error('需要 vnStat 2 的 JSON 数据');
	var seen = {}, rows = {}, interfaces = [];
	configured.forEach(function(setting) {
		if (!setting.device || seen[setting.device]) return;
		seen[setting.device] = true;
		var source = payload.interfaces.find(function(i) { return i.name === setting.device; });
		var item = {
			device: setting.device, label: setting.label || setting.device, available: !!source,
			created: source && source.created ? Number(source.created.timestamp) || 0 : 0,
			updated: source && source.updated ? Number(source.updated.timestamp) || 0 : 0,
			rx: source && source.traffic ? bytes(source.traffic.total.rx) : 0,
			tx: source && source.traffic ? bytes(source.traffic.total.tx) : 0
		};
		interfaces.push(item);
		if (!source || !source.traffic) return;
		(source.traffic.day || []).forEach(function(day) {
			var key = dateKey(day.date);
			if (!rows[key]) rows[key] = { date: key, interfaces: {} };
			if (rows[key].interfaces[item.device]) throw new Error('流量数据包含重复的网卡日期');
			rows[key].interfaces[item.device] = { rx: bytes(day.rx), tx: bytes(day.tx) };
		});
	});
	if (!interfaces.length) throw new Error('尚未配置统计网卡');
	return {
		interfaces: interfaces,
		rows: Object.keys(rows).sort().reverse().map(function(key) { return rows[key]; })
	};
}

function total(row, devices) {
	var result = { rx: 0, tx: 0, available: false };
	devices.forEach(function(device) {
		var value = row.interfaces[device];
		if (!value) return;
		result.rx += value.rx;
		result.tx += value.tx;
		result.available = true;
	});
	return result;
}

function sum(rows, devices) {
	return rows.reduce(function(value, row) {
		var t = total(row, devices);
		value.rx += t.rx;
		value.tx += t.tx;
		return value;
	}, { rx: 0, tx: 0 });
}

function range(rows, count, currentDay) {
	var lower = count === 'all' ? '' : shiftDay(currentDay, 1 - Number(count));
	return rows.filter(function(row) { return row.date >= lower && row.date <= currentDay; });
}

function preferences(values) {
	values = values || {};
	var interval = Number(values.refresh_interval);
	var timezone = values.timezone || 'Asia/Shanghai';
	try { today(timezone); } catch (error) { timezone = 'Asia/Shanghai'; }
	return {
		unit: values.unit === 'binary' ? 'binary' : 'decimal',
		refresh: [5, 10, 15, 30, 60, 120, 300].indexOf(interval) >= 0 ? interval : 5,
		period: ['7', '30', '90', 'all'].indexOf(values.default_period) >= 0 ? values.default_period : '30',
		showLive: values.show_live !== '0', timezone: timezone
	};
}

function rates(previous, current) {
	var result = {};
	if (!previous || !current || previous.boot_id !== current.boot_id) return result;
	var elapsed = Number(current.uptime) - Number(previous.uptime);
	if (!(elapsed > 0)) return result;
	current.interfaces.forEach(function(item) {
		var old = previous.interfaces.find(function(i) { return i.name === item.name; });
		if (!old || !old.available || !item.available) return;
		var rx = bytes(item.rx) - bytes(old.rx), tx = bytes(item.tx) - bytes(old.tx);
		if (rx < 0 || tx < 0) return;
		result[item.name] = { rx: rx / elapsed, tx: tx / elapsed };
	});
	return result;
}

function format(value, unit) {
	var decimal = unit === 'decimal', base = decimal ? 1000 : 1024;
	var units = decimal ? ['B', 'kB', 'MB', 'GB', 'TB', 'PB'] : ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
	var n = value, index = 0;
	while (n >= base && index < units.length - 1) { n /= base; index++; }
	return n.toFixed(index ? 2 : 0) + ' ' + units[index];
}

function csv(rows, interfaces) {
	function escape(value) { return '"' + String(value).replace(/"/g, '""') + '"'; }
	var header = ['日期'];
	interfaces.forEach(function(i) { header.push(i.label + ' 下载（字节）', i.label + ' 上传（字节）'); });
	header.push('合计下载（字节）', '合计上传（字节）');
	var lines = [header.map(escape).join(',')];
	rows.forEach(function(row) {
		var values = [row.date];
		interfaces.forEach(function(i) {
			var data = row.interfaces[i.device];
			values.push(data ? data.rx : '', data ? data.tx : '');
		});
		var t = total(row, interfaces.map(function(i) { return i.device; }));
		values.push(t.available ? t.rx : '', t.available ? t.tx : '');
		lines.push(values.map(escape).join(','));
	});
	return '\ufeff' + lines.join('\r\n') + '\r\n';
}

return baseclass.extend({
	normalize: normalize, today: today, shiftDay: shiftDay, total: total,
	sum: sum, range: range, format: format, csv: csv, preferences: preferences, rates: rates
});
