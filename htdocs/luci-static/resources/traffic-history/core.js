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
	var seen = Object.create(null), rows = Object.create(null), interfaces = [];
	configured.forEach(function(setting) {
		if (!setting.device || seen[setting.device]) return;
		seen[setting.device] = true;
		var source = payload.interfaces.find(function(i) { return i.name === setting.device; });
		var label = setting.label || setting.device;
		var item = {
			device: setting.device, label: label === '4G' ? '移动数据' : label, available: !!source,
			created: source && source.created ? Number(source.created.timestamp) || 0 : 0,
			updated: source && source.updated ? Number(source.updated.timestamp) || 0 : 0,
			rx: source && source.traffic ? bytes(source.traffic.total.rx) : 0,
			tx: source && source.traffic ? bytes(source.traffic.total.tx) : 0
		};
		interfaces.push(item);
		if (!source || !source.traffic) return;
		(source.traffic.day || []).forEach(function(day) {
			var key = dateKey(day.date);
			if (!rows[key]) rows[key] = { date: key, interfaces: Object.create(null) };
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
	interfaces.forEach(function(i) { header.push(i.label + ' [' + i.device + '] 下载（字节）', i.label + ' [' + i.device + '] 上传（字节）'); });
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

function mergeImported(model, imported) {
	if (!imported) return model;
	if (!Array.isArray(imported.records)) throw new Error('导入历史数据格式无效');
	var rows = Object.create(null), seen = Object.create(null);
	model.rows.forEach(function(row) { rows[row.date] = row; });
	imported.records.forEach(function(record) {
		var item = model.interfaces.find(function(i) { return i.device === record.device; });
		if (!item) return;
		var key = record.date, parts = String(key).split('-').map(Number);
		if (dateKey({ year: parts[0], month: parts[1], day: parts[2] }) !== key) throw new Error('导入历史日期无效');
		var identity = key + '/' + item.device;
		if (seen[identity]) throw new Error('导入历史包含重复的网卡日期');
		seen[identity] = true;
		var rx = bytes(record.rx), tx = bytes(record.tx);
		if (!rows[key]) rows[key] = { date: key, interfaces: Object.create(null) };
		var value = rows[key].interfaces[item.device] || { rx: 0, tx: 0 };
		rows[key].interfaces[item.device] = { rx: bytes(value.rx + rx), tx: bytes(value.tx + tx) };
		item.rx = bytes(item.rx + rx); item.tx = bytes(item.tx + tx);
		item.updated = Math.max(item.updated, Number(imported.updated) || 0);
		item.imported = true; item.available = true;
	});
	model.rows = Object.keys(rows).sort().reverse().map(function(key) { return rows[key]; });
	return model;
}

function parseCsv(content, interfaces) {
	if (typeof content !== 'string' || content.length > 8388608) throw new Error('CSV 最大支持 8 MiB');
	// Parse quoted fields, including commas, escaped quotes and line breaks in labels.
	var table = [], row = [], field = '', quoted = false, closed = false;
	content = content.replace(/^\ufeff/, '');
	for (var n = 0; n < content.length; n++) {
		var ch = content[n];
		if (quoted) {
			if (ch === '"' && content[n + 1] === '"') { field += '"'; n++; }
			else if (ch === '"') { quoted = false; closed = true; }
			else field += ch;
		} else if (ch === '"') {
			if (field || closed) throw new Error('CSV 引号格式无效');
			quoted = true;
		} else if (ch === ',' || ch === '\r' || ch === '\n') {
			row.push(field); field = ''; closed = false;
			if (ch !== ',') {
				if (ch === '\r' && content[n + 1] === '\n') n++;
				if (row.some(function(value) { return value !== ''; })) table.push(row);
				row = [];
			}
		} else {
			if (closed) throw new Error('CSV 引号后存在多余字符');
			field += ch;
		}
	}
	if (quoted) throw new Error('CSV 引号未闭合');
	row.push(field);
	if (row.some(function(value) { return value !== ''; })) table.push(row);
	if (table.length < 2 || table[0][0] !== '日期') throw new Error('请选择本插件导出的 CSV（首列为日期，流量单位为字节）');
	var header = table.shift(), columns = Object.create(null), totals = [];
	header.slice(1).forEach(function(name, index) {
		var totalMatch = /^合计(下载|上传)（字节）$/.exec(name);
		if (totalMatch) {
			var direction = totalMatch[1] === '下载' ? 0 : 1;
			if (totals[direction] != null) throw new Error('CSV 存在重复的合计列');
			totals[direction] = index + 1; return;
		}
		var match = /^([\s\S]*) \[([a-zA-Z0-9_.:-]{1,15})\] (下载|上传)（字节）$/.exec(name), candidates, kind;
		if (match) {
			candidates = interfaces.filter(function(i) { return i.device === match[2]; }); kind = match[3];
		} else {
			match = /^([\s\S]*) (下载|上传)（字节）$/.exec(name);
			if (!match) throw new Error('无法识别 CSV 列：' + name);
			candidates = interfaces.filter(function(i) {
				return i.label === match[1] || match[1] === '4G' && i.label === '移动数据';
			}); kind = match[2];
		}
		if (candidates.length !== 1) throw new Error('网卡未配置或旧版 CSV 标签不唯一：' + name);
		var device = candidates[0].device, field = kind === '下载' ? 'rx' : 'tx';
		if (!columns[device]) columns[device] = {};
		if (columns[device][field] != null) throw new Error('CSV 存在重复的网卡列');
		columns[device][field] = index + 1;
	});
	var devices = Object.keys(columns), records = [], seen = Object.create(null), rx = 0, tx = 0;
	if (!devices.length) throw new Error('CSV 没有网卡流量列');
	devices.forEach(function(device) {
		if (columns[device].rx == null || columns[device].tx == null) throw new Error('每块网卡必须同时包含下载和上传列');
	});
	function count(value) {
		if (!/^[0-9]+$/.test(value)) throw new Error('CSV 字节计数必须为非负整数');
		return bytes(value);
	}
	table.forEach(function(values) {
		if (values.length !== header.length) throw new Error('CSV 行的列数与表头不一致');
		var key = values[0], parts = key.split('-').map(Number), rowRx = 0, rowTx = 0, available = false;
		if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number(parts[0]) < 1970 || dateKey({ year: parts[0], month: parts[1], day: parts[2] }) !== key)
			throw new Error('CSV 包含无效日期：' + key);
		devices.forEach(function(device) {
			var pair = columns[device], down = values[pair.rx], up = values[pair.tx];
			if (down === '' && up === '') return;
			var identity = key + '/' + device;
			if (seen[identity]) throw new Error('CSV 包含重复的网卡日期：' + identity);
			seen[identity] = true;
			var record = { date: key, device: device, rx: count(down), tx: count(up) };
			available = true;
			rowRx = bytes(rowRx + record.rx); rowTx = bytes(rowTx + record.tx);
			records.push(record);
		});
		if (totals[0] != null && (available || values[totals[0]] !== '') && count(values[totals[0]]) !== rowRx ||
			totals[1] != null && (available || values[totals[1]] !== '') && count(values[totals[1]]) !== rowTx)
			throw new Error('CSV 合计与网卡流量不一致：' + key);
		rx = bytes(rx + rowRx); tx = bytes(tx + rowTx);
	});
	if (!records.length) throw new Error('CSV 没有可导入的记录');
	if (records.length > 100000) throw new Error('单次最多支持 100000 条网卡日记录');
	records.sort(function(a, b) { return (a.date + '/' + a.device).localeCompare(b.date + '/' + b.device); });
	return { records: records, rx: rx, tx: tx };
}

function importChunks(records) {
	var chunks = [], content = '';
	records.forEach(function(record) {
		var line = [record.date, record.device, record.rx, record.tx].join('\t') + '\n';
		if (content.length + line.length > 40000) { chunks.push(content); content = ''; }
		content += line;
	});
	if (content) chunks.push(content);
	return chunks;
}

return baseclass.extend({
	normalize: normalize, today: today, shiftDay: shiftDay, total: total,
	sum: sum, range: range, format: format, csv: csv, preferences: preferences, rates: rates,
	mergeImported: mergeImported, parseCsv: parseCsv, importChunks: importChunks
});
