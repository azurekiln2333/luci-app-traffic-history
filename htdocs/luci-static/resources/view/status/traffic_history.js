'use strict';
'require view';
'require fs';
'require uci';
'require poll';
'require ui';
'require rpc';
'require traffic-history.core as history';

var setOptions = rpc.declare({ object: 'uci', method: 'set', params: ['config', 'section', 'values'] });
var commitOptions = rpc.declare({ object: 'uci', method: 'commit', params: ['config'] });

function request() {
	return Promise.all([fs.exec('/usr/libexec/traffic-history-json'), uci.load('traffic_history')]).then(function(results) {
		if (results[0].code !== 0) throw new Error('后台尚未准备好，请检查 traffic_history 服务');
		var settings = uci.sections('traffic_history', 'interface').map(function(s) {
			return { device: s.device, label: s.label };
		});
		var payload = JSON.parse(results[0].stdout);
		var options = history.preferences(uci.get('traffic_history', 'main'));
		return { model: history.normalize(payload.history || payload, settings), live: payload.live,
			options: options, timezone: options.timezone };
	});
}

function timestamp(value, timezone) {
	if (!value) return '等待首次记录';
	return new Intl.DateTimeFormat('zh-CN', {
		timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
	}).format(new Date(value * 1000));
}

return view.extend({
	load: function() {
		return request().catch(function(error) { return { error: error.message }; });
	},

	render: function(data) {
		var self = this;
		this.data = data;
		this.period = data.options ? data.options.period : '30';
		this.device = 'all';
		this.page = 0;
		this.busy = false;
		if (!document.querySelector('link[data-traffic-history]'))
			document.head.appendChild(E('link', { rel: 'stylesheet', href: L.resource('traffic-history/style.css'), 'data-traffic-history': '1' }));

		this.scope = E('select', { class: 'cbi-input-select', 'aria-label': '统计出口', change: function() {
			self.device = this.value; self.page = 0; self.paint();
		}}, [E('option', { value: 'all' }, 'WAN + 4G 合计')]);
		this.duration = E('select', { class: 'cbi-input-select', 'aria-label': '日期范围', change: function() {
			self.period = this.value; self.page = 0; self.paint();
		}}, [E('option', { value: '7' }, '最近 7 天'), E('option', { value: '30', selected: true }, '最近 30 天'),
			E('option', { value: '90' }, '最近 90 天'), E('option', { value: 'all' }, '全部记录')]);
		this.duration.value = this.period;
		this.refreshButton = E('button', { class: 'cbi-button cbi-button-neutral', click: function() { return self.refresh(true); } }, '刷新');
		this.settingsButton = E('button', { class: 'cbi-button cbi-button-neutral', click: function() { self.settings(); } }, '设置');
		this.exportButton = E('button', { class: 'cbi-button cbi-button-action', click: function() { self.exportCsv(); } }, '导出 CSV');
		this.content = E('div', { class: 'th-content' });
		this.notice = E('p', { class: 'th-notice', role: 'status' });
		this.root = E('div', { class: 'traffic-history' }, [
			E('div', { class: 'th-heading' }, [E('div', {}, [E('h2', {}, '每日流量'),
				E('p', {}, '记录 WAN 与 4G 的每日上传和下载，关闭浏览器后仍持续统计。')]),
				E('div', { class: 'th-actions' }, [this.settingsButton, this.refreshButton, this.exportButton])]),
			E('div', { class: 'th-controls' }, [E('label', {}, ['出口 ', this.scope]), E('label', {}, ['日期 ', this.duration])]),
			this.notice, this.content,
			E('p', { class: 'th-footnote' }, '每日历史从启用记录时开始累计，首日仅包含启用后的流量。历史每分钟保存，实时网卡计数按页面刷新间隔读取；突然断电可能损失最后约一分钟未写盘的数据。接口概览计数覆盖网卡本次启动或重建以来的流量，范围不同。')
		]);
		this.paint();
		this.pollFunction = function() {
			if (!self.root.isConnected) { poll.remove(self.pollFunction); return; }
			return self.refresh(false);
		};
		this.setPolling();
		return this.root;
	},

	setPolling: function() {
		poll.remove(this.pollFunction);
		poll.add(this.pollFunction, this.data.options ? this.data.options.refresh : 5);
	},

	format: function(value) {
		return history.format(value, this.data.options ? this.data.options.unit : 'decimal');
	},

	settings: function() {
		var self = this, options = this.data.options || history.preferences();
		function select(items, selected) {
			var control = E('select', { class: 'cbi-input-select' }, items.map(function(item) {
				return E('option', { value: item[0] }, item[1]);
			}));
			control.value = String(selected); return control;
		}
		var unit = select([['decimal', '十进制 · kB / MB / GB（1000）'], ['binary', '二进制 · KiB / MiB / GiB（1024）']], options.unit);
		var interval = select([5, 10, 15, 30, 60, 120, 300].map(function(n) { return [n, n + ' 秒']; }), options.refresh);
		var period = select([['7', '最近 7 天'], ['30', '最近 30 天'], ['90', '最近 90 天'], ['all', '全部记录']], options.period);
		var live = select([['1', '显示'], ['0', '隐藏']], options.showLive ? '1' : '0');
		var timezone = E('input', { class: 'cbi-input-text', value: options.timezone });
		var error = E('p', { class: 'th-notice', role: 'alert' });
		var save = E('button', { class: 'cbi-button cbi-button-positive', click: function() {
			var zone = timezone.value.trim();
			try { history.today(zone); } catch (e) { error.textContent = '时区无效，例如 Asia/Shanghai。'; return; }
			save.disabled = true;
			return setOptions('traffic_history', 'main', { unit: unit.value, refresh_interval: interval.value,
				default_period: period.value, show_live: live.value, timezone: zone }).then(function() {
				return commitOptions('traffic_history');
			}).then(function() {
				uci.unload('traffic_history');
				self.period = period.value; self.duration.value = self.period; self.page = 0;
				self.data.options = history.preferences({ unit: unit.value, refresh_interval: interval.value,
					default_period: period.value, show_live: live.value, timezone: zone });
				self.data.timezone = zone;
				self.paint();
			}).then(function() {
				self.setPolling(); ui.hideModal();
				ui.addNotification(null, E('p', {}, '流量统计设置已保存。'), 'info');
			}).catch(function(e) { error.textContent = '保存失败：' + e.message; }).finally(function() { save.disabled = false; });
		}}, '保存设置');
		ui.showModal('流量统计设置', [
			E('div', { class: 'traffic-history th-settings' }, [
				E('label', {}, ['流量单位', unit]), E('label', {}, ['页面刷新间隔', interval]),
				E('label', {}, ['默认日期范围', period]), E('label', {}, ['实时流量', live]),
				E('label', {}, ['页面时区', timezone]),
				E('p', {}, '1 GiB ≈ 1.074 GB，切换单位只改变显示，CSV 始终导出原始字节。'),
				E('p', {}, '实时网卡计数和速率按刷新间隔更新；每日历史每分钟写盘。页面时区应与路由器系统时区一致。'), error]),
			E('div', { class: 'right' }, [E('button', { class: 'cbi-button', click: ui.hideModal }, '取消'), ' ', save])
		]);
	},

	refresh: function(manual) {
		var self = this;
		if (this.busy) return Promise.resolve();
		this.busy = true;
		this.refreshButton.disabled = true;
		return request().then(function(data) {
			data.rates = history.rates(self.data.live, data.live);
			self.data = data;
			self.notice.textContent = '';
			self.paint();
		}).catch(function(error) {
			self.notice.textContent = '刷新失败：' + error.message + '。页面保留上次读取的数据。';
			if (manual) ui.addNotification(null, E('p', {}, error.message), 'warning');
		}).finally(function() { self.busy = false; self.refreshButton.disabled = false; });
	},

	selection: function() {
		return this.data.model.interfaces.filter(function(i) { return this.device === 'all' || i.device === this.device; }, this);
	},

	visibleRows: function() {
		return history.range(this.data.model.rows, this.period, history.today(this.data.timezone));
	},

	paint: function() {
		var self = this;
		if (!this.data.model) {
			this.exportButton.disabled = true;
			this.content.replaceChildren(E('div', { class: 'th-empty' }, [E('strong', {}, '尚未读到流量记录'),
				E('p', {}, this.data.error || '等待后台首次写入，请稍后刷新。')]));
			return;
		}
		var model = this.data.model, selected = this.selection(), devices = selected.map(function(i) { return i.device; });
		var current = history.today(this.data.timezone), rows = this.visibleRows();
		var today = history.sum(model.rows.filter(function(r) { return r.date === current; }), devices);
		var month = history.sum(model.rows.filter(function(r) { return r.date.slice(0, 7) === current.slice(0, 7) && r.date <= current; }), devices);
		var period = history.sum(rows, devices);
		var saved = Math.max.apply(null, model.interfaces.map(function(i) { return i.updated; }));
		var labels = selected.map(function(i) { return i.label; }).join(' + ');
		var options = [E('option', { value: 'all' }, model.interfaces.map(function(i) { return i.label; }).join(' + ') + ' 合计')];
		model.interfaces.forEach(function(i) { options.push(E('option', { value: i.device }, i.label + ' · ' + i.device)); });
		this.scope.replaceChildren.apply(this.scope, options);
		this.scope.value = this.device;
		this.exportButton.disabled = !rows.length;
		function card(title, totals, subtitle) {
			return E('div', { class: 'th-card' }, [E('div', { class: 'th-card-title' }, title),
				E('strong', { class: 'th-card-total' }, self.format(totals.rx + totals.tx)),
				E('div', { class: 'th-card-detail' }, [E('span', { class: 'th-rx-text' }, '下载 ' + self.format(totals.rx)),
					E('span', { class: 'th-tx-text' }, '上传 ' + self.format(totals.tx))]), E('small', {}, subtitle)]);
		}
		var cards = E('div', { class: 'th-summary' }, [card('今日 · ' + current, today, labels),
			card('本月', month, '已记录日期的累计量'), card('所选日期范围', period, rows.length + ' 个有记录的日期')]);
		var interfaceCards = E('div', { class: 'th-interface-grid' }, model.interfaces.map(function(i) {
			return card(i.label + ' · ' + i.device, { rx: i.rx, tx: i.tx }, i.available ? '已记录上传 + 下载 · 开始记录：' + timestamp(i.created, self.data.timezone) : '等待初始化');
		}));
		var fresh = E('p', { class: 'th-updated' }, '数据更新时间：' + timestamp(saved, this.data.timezone) + ' · ' + this.data.timezone);
		var oldScroll = this.content.querySelector('.th-chart-scroll');
		var scroll = oldScroll ? oldScroll.scrollLeft : 0;
		var panels = [cards, interfaceCards, fresh];
		if (this.data.options.showLive) panels.push(this.livePanel(selected));
		panels.push(this.chart(rows, devices), this.table(rows, selected));
		this.content.replaceChildren.apply(this.content, panels);
		var nextScroll = this.content.querySelector('.th-chart-scroll');
		if (nextScroll) nextScroll.scrollLeft = scroll;
	},

	livePanel: function(interfaces) {
		var self = this, live = this.data.live, rates = this.data.rates || {};
		return E('section', { class: 'th-panel' }, [E('h3', {}, '实时流量 · 每 ' + this.data.options.refresh + ' 秒刷新'),
			E('div', { class: 'th-interface-grid' }, interfaces.map(function(i) {
				var sample = live && live.interfaces.find(function(item) { return item.name === i.device; });
				if (!sample || !sample.available) return E('div', { class: 'th-card' }, [E('strong', {}, i.label + ' · ' + i.device), E('p', {}, '网卡当前不在线')]);
				var rate = rates[i.device];
				return E('div', { class: 'th-card' }, [E('div', { class: 'th-card-title' }, i.label + ' · ' + i.device),
					E('div', { class: 'th-live-rate' }, [E('strong', { class: 'th-rx-text' }, '↓ ' + (rate ? self.format(rate.rx) + '/s' : '采样中…')),
						E('strong', { class: 'th-tx-text' }, '↑ ' + (rate ? self.format(rate.tx) + '/s' : '采样中…'))]),
					E('small', {}, '网卡本次启动或重建以来的实时计数'),
					E('div', { class: 'th-card-detail' }, [E('span', {}, '下载 ' + self.format(sample.rx)), E('span', {}, '上传 ' + self.format(sample.tx))])]);
			})), E('p', { class: 'th-chart-caption' }, '速率根据两次采样计算；首次打开需等待一次刷新。实时计数范围与每日历史不同，重启后会清零。')]);
	},

	chart: function(rows, devices) {
		var self = this, series = rows.slice(0, 90).reverse(), peak = 1;
		series.forEach(function(row) { var t = history.total(row, devices); peak = Math.max(peak, t.rx + t.tx); });
		var bars = series.map(function(row, index) {
			var t = history.total(row, devices), title = row.date + '\n下载 ' + self.format(t.rx) + '\n上传 ' + self.format(t.tx);
			return E('div', { class: 'th-day', title: title, tabindex: '0', role: 'img', 'aria-label': title }, [
				E('div', { class: 'th-day-bar' }, [
					E('div', { class: 'th-segment th-tx', style: 'height:' + (t.tx / peak * 160) + 'px;' + (t.tx ? 'min-height:2px' : '') }),
					E('div', { class: 'th-segment th-rx', style: 'height:' + (t.rx / peak * 160) + 'px;' + (t.rx ? 'min-height:2px' : '') })]),
				E('small', {}, series.length <= 20 || index % 5 === 0 || index === series.length - 1 ? row.date.slice(5) : '\u00a0')]);
		});
		return E('section', { class: 'th-panel' }, [E('div', { class: 'th-panel-heading' }, [E('h3', {}, '每日趋势'),
			E('div', { class: 'th-legend' }, [E('span', { class: 'th-rx-text' }, '● 下载'), E('span', { class: 'th-tx-text' }, '● 上传')])]),
			series.length ? E('div', { class: 'th-chart-scroll' }, E('div', { class: 'th-bars' }, bars)) : E('p', { class: 'th-empty' }, '当前范围没有记录'),
			E('small', { class: 'th-chart-caption' }, rows.length > 90 ? '图表展示最近 90 个有记录的日期；表格和 CSV 包含所选范围全部记录。' : '悬停或聚焦柱形查看当天数据。')]);
	},

	table: function(rows, interfaces) {
		var self = this, size = 30, pages = Math.max(1, Math.ceil(rows.length / size));
		this.page = Math.min(this.page, pages - 1);
		var header = [E('th', {}, '日期')];
		interfaces.forEach(function(i) { header.push(E('th', {}, i.label + ' 下载'), E('th', {}, i.label + ' 上传')); });
		header.push(E('th', {}, '总流量'));
		var body = rows.slice(this.page * size, (this.page + 1) * size).map(function(row) {
			var cells = [E('td', {}, row.date)];
			interfaces.forEach(function(i) {
				var data = row.interfaces[i.device];
				cells.push(E('td', { class: 'th-rx-text' }, data ? self.format(data.rx) : '—'),
					E('td', { class: 'th-tx-text' }, data ? self.format(data.tx) : '—'));
			});
			var total = history.total(row, interfaces.map(function(i) { return i.device; }));
			cells.push(E('td', {}, total.available ? self.format(total.rx + total.tx) : '—'));
			return E('tr', {}, cells);
		});
		if (!body.length) body.push(E('tr', {}, E('td', { colspan: header.length, class: 'th-empty' }, '当前范围没有记录')));
		return E('section', { class: 'th-panel' }, [E('h3', {}, '每日明细'),
			E('div', { class: 'th-table-scroll' }, E('table', { class: 'table th-table' }, [E('thead', {}, E('tr', {}, header)), E('tbody', {}, body)])),
			E('div', { class: 'th-pager' }, [E('span', {}, '共 ' + rows.length + ' 天 · 第 ' + (this.page + 1) + ' / ' + pages + ' 页'),
				E('button', { class: 'cbi-button', disabled: this.page === 0, click: function() { self.page--; self.paint(); } }, '上一页'),
				E('button', { class: 'cbi-button', disabled: this.page === pages - 1, click: function() { self.page++; self.paint(); } }, '下一页')])]);
	},

	exportCsv: function() {
		if (!this.data.model) return;
		var content = history.csv(this.visibleRows(), this.selection());
		var url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
		var link = E('a', { href: url, download: 'traffic-' + history.today(this.data.timezone) + '-' + this.period + '.csv' });
		document.body.appendChild(link); link.click(); link.remove();
		setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
	},

	handleSaveApply: null, handleSave: null, handleReset: null
});
