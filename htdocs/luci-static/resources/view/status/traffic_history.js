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

/* Local, dependency-free inline icons (16px grid, currentColor stroke). */
var ICONS = {
	refresh: '<path d="M13.4 8a5.4 5.4 0 1 1-1.8-4.1"/><path d="M13.5 1.9v3.2h-3.2"/>',
	settings: '<path d="M2.6 4.5h5.6M11.9 4.5h1.5M2.6 11.5h1.5M7.9 11.5h5.5"/><circle cx="10.1" cy="4.5" r="1.7"/><circle cx="5.8" cy="11.5" r="1.7"/>',
	download: '<path d="M8 2.2v7.5"/><path d="M5 6.9 8 9.9l3-3"/><path d="M2.6 12.6h10.8"/>',
	upload: '<path d="M8 10.1V2.6"/><path d="M5 5.7l3-3 3 3"/><path d="M2.6 12.6h10.8"/>',
	chart: '<path d="M2.4 13.2h11.2"/><path d="M4 10.6 6.8 7l2.3 1.9L12.8 4"/>',
	table: '<path d="M2.4 3.4h11.2v9.2H2.4z"/><path d="M2.4 6.8h11.2"/><path d="M6.6 6.8v5.8"/>',
	speed: '<path d="M2.6 11.6a5.9 5.9 0 1 1 10.8 0"/><path d="M8 11.4 10.6 7.4"/>',
	sum: '<path d="M4.2 3.2h7.6L8 8l3.8 4.8H4.2"/>',
	calendar: '<path d="M2.6 4.2h10.8v9H2.6z"/><path d="M2.6 7.4h10.8"/><path d="M5.6 2.2v2.4M10.4 2.2v2.4"/>',
	list: '<path d="M3 4.6h10M3 8h10M3 11.4h6"/>',
	wan: '<circle cx="8" cy="8" r="5.6"/><path d="M2.4 8h11.2"/><path d="M8 2.4c2.3 2.7 2.3 8.5 0 11.2M8 2.4c-2.3 2.7-2.3 8.5 0 11.2"/>',
	mobile: '<path d="M2.6 6.2a8 8 0 0 1 10.8 0"/><path d="M5 8.8a4.8 4.8 0 0 1 6 0"/><circle cx="8" cy="11.6" r=".9"/>'
};

function icon(name, extra) {
	var span = E('span', { class: 'th-icon' + (extra ? ' ' + extra : ''), 'aria-hidden': 'true' });
	span.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" ' +
		'stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">' +
		(ICONS[name] || '') + '</svg>';
	return span;
}

function request() {
	return Promise.all([fs.exec_direct('/usr/libexec/traffic-history-json', [], 'json'), uci.load('traffic_history')]).then(function(results) {
		var settings = uci.sections('traffic_history', 'interface').map(function(s) {
			return { device: s.device, label: s.label };
		});
		var payload = results[0];
		var options = history.preferences(uci.get('traffic_history', 'main'));
		return { model: history.mergeImported(history.normalize(payload.history || payload, settings), payload.imported), live: payload.live,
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
		this.scopeKey = null;
		this.page = 0;
		this.busy = false;
		if (!document.querySelector('link[data-traffic-history]'))
			document.head.appendChild(E('link', { rel: 'stylesheet', href: L.resource('traffic-history/style.css'), 'data-traffic-history': '1' }));

		this.scope = E('select', { class: 'cbi-input-select', 'aria-label': '统计出口', change: function() {
			self.device = this.value; self.page = 0; self.paint();
		}}, [E('option', { value: 'all' }, '全部出口')]);
		this.duration = E('select', { class: 'cbi-input-select', 'aria-label': '日期范围', change: function() {
			self.period = this.value; self.page = 0; self.paint();
		}}, [E('option', { value: '7' }, '最近 7 天'), E('option', { value: '30', selected: true }, '最近 30 天'),
			E('option', { value: '90' }, '最近 90 天'), E('option', { value: 'all' }, '全部记录')]);
		this.duration.value = this.period;
		this.refreshButton = E('button', { class: 'cbi-button cbi-button-action th-button-primary', click: function() { return self.refresh(true); } }, [icon('refresh'), '刷新']);
		this.settingsButton = E('button', { class: 'cbi-button cbi-button-neutral', click: function() { self.settings(); } }, [icon('settings'), '设置']);
		this.exportButton = E('button', { class: 'cbi-button cbi-button-neutral', click: function() { self.exportCsv(); } }, [icon('download'), '导出 CSV']);
		this.importButton = E('button', { class: 'cbi-button cbi-button-neutral', click: function() { self.importCsv(); } }, [icon('upload'), '导入 CSV']);
		this.notice = E('p', { class: 'th-notice', role: 'status' });
		this.controls = E('div', { class: 'th-controls' }, [
			E('label', {}, [E('span', {}, '历史出口'), this.scope]),
			E('label', {}, [E('span', {}, '日期范围'), this.duration])]);
		this.overviewContent = E('div', { class: 'th-overview' });
		this.historyUpdated = E('p', { class: 'th-updated' });
		this.historyToolbar = E('div', { class: 'th-history-toolbar' }, [
			E('div', { class: 'th-toolbar-title' }, [E('h3', { class: 'th-section-title' }, [icon('chart'), '历史统计']), this.historyUpdated]),
			this.controls]);
		this.historyContent = E('div', { class: 'th-history-content' });
		this.content = E('div', { class: 'th-content' }, [this.overviewContent, this.historyToolbar, this.historyContent]);
		this.headingStatus = E('span', { class: 'th-heading-status' });
		this.updateHeadingStatus();
		this.root = E('div', { class: 'traffic-history' }, [
			E('div', { class: 'th-heading' }, [
				E('div', { class: 'th-heading-copy' }, [
					E('div', { class: 'th-eyebrow' }, [E('span', { class: 'th-eyebrow-line', 'aria-hidden': 'true' }), 'TRAFFIC HISTORY']),
					E('h2', {}, ['每日流量', this.headingStatus]),
					E('p', { class: 'th-heading-sub' }, '查看 WAN 与移动数据的每日用量、实时速率和历史趋势。')]),
				E('div', { class: 'th-actions' }, [this.settingsButton, this.exportButton, this.importButton, this.refreshButton])]),
			this.notice, this.content,
			E('div', { class: 'th-footnote' }, [
				E('p', {}, '每日历史从启用记录时开始累计。首日只包含启用后的流量。'),
				E('p', {}, '历史每分钟保存一次。实时计数按页面刷新间隔读取。突然断电可能丢失最后约一分钟数据。'),
				E('p', {}, '出口累计从开始记录算起，包含导入的历史。接口概览计数按网卡本次启动计算，范围与每日历史不同。')])
		]);
		this.paint();
		this.pollFunction = function() {
			if (!self.root.isConnected) { poll.remove(self.pollFunction); return; }
			return self.refresh(false);
		};
		this.setPolling();
		return this.root;
	},

	updateHeadingStatus: function() {
		var seconds = this.data.options ? this.data.options.refresh : 5;
		this.headingStatus.replaceChildren(E('i', { class: 'th-heading-dot', 'aria-hidden': 'true' }),
			E('span', {}, '每 ' + seconds + ' 秒刷新'));
	},

	setPolling: function() {
		poll.remove(this.pollFunction);
		poll.add(this.pollFunction, this.data.options ? this.data.options.refresh : 5);
	},

	format: function(value) {
		return history.format(value, this.data.options ? this.data.options.unit : 'decimal');
	},

	amount: function(value, className) {
		var parts = value == null ? null : this.format(value).split(' ');
		return E('strong', { class: className || 'th-card-total' }, parts ? [
			E('span', { class: 'th-value' }, parts[0]), E('span', { class: 'th-unit' }, parts[1])
		] : '—');
	},

	directions: function(totals) {
		var self = this;
		return E('div', { class: 'th-card-detail' }, [['rx', '↓ 下载'], ['tx', '↑ 上传']].map(function(direction) {
			return E('div', { class: 'th-direction th-' + direction[0] + '-text' }, [
				E('span', {}, direction[1]), E('strong', {}, totals.available === false ? '—' : self.format(totals[direction[0]]))]);
		}));
	},

	settings: function() {
		var self = this, options = this.data.options || history.preferences();
		function select(items, selected) {
			var control = E('select', { class: 'cbi-input-select' }, items.map(function(item) {
				return E('option', { value: item[0] }, item[1]);
			}));
			control.value = String(selected); return control;
		}
		function field(label, control, hint) {
			return E('label', { class: 'th-field' }, [
				E('span', { class: 'th-field-label' }, label),
				E('div', { class: 'th-field-control' }, [E('div', { class: 'th-field-input' }, control), E('small', { class: 'th-field-hint' }, hint)])]);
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
				self.updateHeadingStatus();
				self.paint();
			}).then(function() {
				self.setPolling(); ui.hideModal();
				ui.addNotification(null, E('p', {}, '流量统计设置已保存。'), 'info');
			}).catch(function(e) { error.textContent = '保存失败：' + e.message; }).finally(function() { save.disabled = false; });
		}}, '保存设置');
		ui.showModal('流量统计设置', [
			E('div', { class: 'traffic-history th-settings' }, [
				E('p', { class: 'th-eyebrow' }, 'PREFERENCES'),
				E('div', { class: 'th-settings-group' }, [
					field('流量单位', unit, '切换单位只改变显示，CSV 始终导出原始字节。'),
					field('页面刷新间隔', interval, '实时计数按此间隔读取。'),
					field('默认日期范围', period, '打开页面时使用这个范围。'),
					field('实时流量', live, '隐藏后不再显示实时面板。'),
					field('页面时区', timezone, '请与路由器系统时区保持一致。')]),
				E('p', { class: 'th-settings-note' }, '1 GiB ≈ 1.074 GB。每日历史每分钟写盘。'), error]),
			E('div', { class: 'traffic-history th-modal-actions' }, [E('button', { class: 'cbi-button', click: ui.hideModal }, '取消'), save])
		]);
	},

	refresh: function(manual) {
		var self = this;
		if (this.busy || this.importing) return Promise.resolve();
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
			this.importButton.disabled = true;
			this.historyToolbar.hidden = true;
			this.historyContent.replaceChildren();
			this.overviewContent.replaceChildren(E('div', { class: 'th-empty' }, [E('strong', {}, '尚未读到流量记录'),
				E('p', {}, this.data.error || '等待后台首次写入，请稍后刷新。')]));
			return;
		}
		var model = this.data.model;
		if (this.device !== 'all' && !model.interfaces.some(function(i) { return i.device === self.device; })) this.device = 'all';
		var selected = this.selection(), devices = selected.map(function(i) { return i.device; });
		var current = history.today(this.data.timezone), rows = this.visibleRows();
		var month = history.sum(model.rows.filter(function(r) { return r.date.slice(0, 7) === current.slice(0, 7) && r.date <= current; }), devices);
		var period = history.sum(rows, devices);
		var lifetime = selected.reduce(function(total, item) {
			total.rx += item.rx; total.tx += item.tx; return total;
		}, { rx: 0, tx: 0 });
		var saved = Math.max.apply(null, model.interfaces.map(function(i) { return i.updated; }));
		var labels = selected.map(function(i) { return i.label; }).join(' + ');
		var scopeKey = JSON.stringify(model.interfaces.map(function(i) { return [i.device, i.label]; }));
		if (this.scopeKey !== scopeKey) {
			var options = [E('option', { value: 'all' }, model.interfaces.map(function(i) { return i.label; }).join(' + ') + ' 合计')];
			model.interfaces.forEach(function(i) { options.push(E('option', { value: i.device }, i.label + ' · ' + i.device)); });
			this.scope.replaceChildren.apply(this.scope, options);
			this.scopeKey = scopeKey;
		}
		if (this.scope.value !== this.device) this.scope.value = this.device;
		this.exportButton.disabled = !rows.length;
		this.importButton.disabled = !!this.importing;
		function card(title, totals, subtitle, iconName) {
			return E('div', { class: 'th-card th-stat' }, [
				E('div', { class: 'th-card-head' }, [E('span', { class: 'th-card-title' }, [icon(iconName, 'th-stat-icon'), title])]),
				self.amount(totals.rx + totals.tx), self.directions(totals), E('small', {}, subtitle)]);
		}
		var cards = E('div', { class: 'th-summary' }, [card('本月累计', month, current.slice(0, 7) + ' · ' + labels, 'calendar'),
			card('所选日期范围', period, rows.length + ' 个有记录的日期 · ' + labels, 'list'), card('历史累计', lifetime, '开始记录以来 · ' + labels, 'sum')]);
		this.historyUpdated.textContent = '历史更新：' + timestamp(saved, this.data.timezone);
		this.historyToolbar.hidden = false;
		var scrollSelectors = ['.th-chart-scroll', '.th-table-scroll'];
		var scrollPositions = scrollSelectors.map(function(selector) {
			return Array.prototype.map.call(self.content.querySelectorAll(selector), function(element) { return element.scrollLeft; });
		});
		var panels = [this.todayPanel(current)];
		if (this.data.options.showLive) panels.push(this.livePanel(model.interfaces));
		// Keep filter elements mounted so polling preserves focus and open controls.
		this.overviewContent.replaceChildren.apply(this.overviewContent, panels);
		this.historyContent.replaceChildren(cards, this.chart(rows, devices), this.table(rows, selected), this.lifetimePanel());
		scrollSelectors.forEach(function(selector, index) {
			Array.prototype.forEach.call(self.content.querySelectorAll(selector), function(element, offset) {
				element.scrollLeft = scrollPositions[index][offset] || 0;
			});
		});
	},

	todayPanel: function(current) {
		var self = this, model = this.data.model;
		var row = model.rows.find(function(item) { return item.date === current; }) || { interfaces: {} };
		var total = history.total(row, model.interfaces.map(function(i) { return i.device; }));
		var recorded = model.interfaces.filter(function(i) { return !!row.interfaces[i.device]; }).length;
		var cards = [E('article', { class: 'th-card th-today-card th-today-total', 'data-device': 'all', 'aria-label': '今日全部出口合计' }, [
			E('div', { class: 'th-card-head' }, [
				E('span', { class: 'th-card-title' }, [icon('calendar', 'th-stat-icon'), '今日合计']),
				E('span', { class: 'th-tag' }, '全部出口')]),
			this.amount(total.available ? total.rx + total.tx : null), this.directions(total),
			E('small', {}, recorded ? recorded + ' / ' + model.interfaces.length + ' 个出口有今日记录' : '等待今日首次保存')
		])];
		model.interfaces.forEach(function(i) {
			var value = history.total(row, [i.device]), volume = value.rx + value.tx;
			var share = total.rx + total.tx > 0 && value.available ? volume / (total.rx + total.tx) * 100 : 0;
			cards.push(E('article', { class: 'th-card th-today-card', 'data-device': i.device, 'aria-label': '今日' + i.label + '流量' }, [
				E('div', { class: 'th-card-head' }, [E('div', { class: 'th-interface-name' }, [
					E('span', { class: 'th-card-title' }, [icon(i.label === 'WAN' ? 'wan' : 'mobile', 'th-stat-icon'), i.label]), E('code', {}, i.device)]),
					E('span', { class: 'th-tag' + (value.available ? ' th-tag-recorded' : '') }, value.available ? '今日已记录' : '暂无记录')]),
				self.amount(value.available ? volume : null), self.directions(value),
				E('div', { class: 'th-share', 'aria-hidden': 'true' }, E('span', { style: 'width:' + share.toFixed(2) + '%' })),
				E('small', {}, value.available ? total.rx + total.tx > 0 ? '占今日合计 ' + share.toFixed(1) + '%' : '今日已记录，暂无流量' : '今日暂无已保存记录')
			]));
		});
		return E('section', { class: 'th-today', 'aria-label': '今日流量' }, [
			E('div', { class: 'th-section-heading' }, [E('h3', { class: 'th-section-title' }, [icon('calendar'), '今日流量']),
				E('span', { class: 'th-meta' }, current + ' · ' + this.data.timezone)]),
			E('div', { class: 'th-today-grid' }, cards)
		]);
	},

	livePanel: function(interfaces) {
		var self = this, live = this.data.live, rates = this.data.rates || {};
		return E('section', { class: 'th-panel th-live', 'aria-label': '实时流量' }, [
			E('div', { class: 'th-panel-heading' }, [E('h3', { class: 'th-section-title' }, [icon('speed'), '实时流量']),
				E('span', { class: 'th-meta' }, '每 ' + this.data.options.refresh + ' 秒采样')]),
			E('div', { class: 'th-live-grid' }, interfaces.map(function(i) {
				var sample = live && live.interfaces.find(function(item) { return item.name === i.device; });
				var available = sample && sample.available, rate = rates[i.device];
				return E('div', { class: 'th-live-item', 'data-device': i.device }, [
					E('div', { class: 'th-card-head' }, [E('div', { class: 'th-interface-name' }, [
						E('strong', {}, i.label), E('code', {}, i.device)]),
						E('span', { class: 'th-live-status' + (available ? ' th-live-available' : '') }, available ? '网卡可用' : '网卡当前不在线')]),
					E('div', { class: 'th-live-rate' }, [['rx', '↓ 下载速率'], ['tx', '↑ 上传速率']].map(function(direction) {
						return E('div', { class: 'th-' + direction[0] + '-text' }, [E('small', {}, direction[1]),
							E('strong', {}, available ? rate ? self.format(rate[direction[0]]) + '/s' : '采样中…' : '—')]);
					})),
					E('small', { class: 'th-meta' }, available ? '本次网卡计数：下载 ' + self.format(sample.rx) + ' / 上传 ' + self.format(sample.tx) : '网卡恢复后自动继续采样')
				]);
			})), E('p', { class: 'th-chart-caption' }, '速率按两次采样计算。网卡重启或重建后，本次计数会清零。')]);
	},

	lifetimePanel: function() {
		var self = this;
		return E('section', { class: 'th-panel th-table-panel th-lifetime' }, [
			E('div', { class: 'th-panel-heading' }, [E('h3', { class: 'th-section-title' }, [icon('sum'), '出口累计']),
				E('span', { class: 'th-meta' }, '开始记录以来的全部流量')]),
			E('div', { class: 'th-table-scroll' }, E('table', { class: 'table th-table' }, [
				E('thead', {}, E('tr', {}, ['统计出口', '开始记录', '下载', '上传', '总流量'].map(function(label) { return E('th', {}, label); }))),
				E('tbody', {}, this.data.model.interfaces.map(function(i) {
					return E('tr', {}, [E('td', {}, [E('div', { class: 'th-interface-name' }, [E('strong', {}, i.label), E('code', {}, i.device)]),
						i.imported ? E('small', { class: 'th-meta' }, '包含导入的历史流量') : '']),
						E('td', {}, timestamp(i.created, self.data.timezone)),
						E('td', { class: 'th-rx-text' }, i.available ? self.format(i.rx) : '—'),
						E('td', { class: 'th-tx-text' }, i.available ? self.format(i.tx) : '—'),
						E('td', {}, i.available ? self.format(i.rx + i.tx) : '—')]);
				}))
			]))
		]);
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
		return E('section', { class: 'th-panel th-trend' }, [E('div', { class: 'th-panel-heading' }, [E('h3', { class: 'th-section-title' }, [icon('chart'), '每日趋势']),
			E('div', { class: 'th-legend' }, [E('span', { class: 'th-rx-text' }, '● 下载'), E('span', { class: 'th-tx-text' }, '● 上传')])]),
			series.length ? E('div', { class: 'th-chart-frame' }, [
				E('div', { class: 'th-chart-axis', 'aria-hidden': 'true' }, [1, 2 / 3, 1 / 3, 0].map(function(fraction) {
					return E('span', {}, self.format(peak * fraction));
				})), E('div', { class: 'th-chart-scroll' }, E('div', { class: 'th-bars' }, bars))
			]) : E('p', { class: 'th-empty' }, '当前范围没有记录'),
			E('small', { class: 'th-chart-caption' }, rows.length > 90 ? '图表展示最近 90 个有记录的日期。表格和 CSV 包含所选范围全部记录。' : '悬停或聚焦柱形查看当天数据。')]);
	},

	table: function(rows, interfaces) {
		var self = this, size = 30, pages = Math.max(1, Math.ceil(rows.length / size)), current = history.today(this.data.timezone);
		this.page = Math.min(this.page, pages - 1);
		var header = [E('th', {}, '日期')];
		interfaces.forEach(function(i) { header.push(E('th', {}, i.label + ' 下载'), E('th', {}, i.label + ' 上传')); });
		header.push(E('th', {}, '总流量'));
		var body = rows.slice(this.page * size, (this.page + 1) * size).map(function(row) {
			var cells = [E('td', {}, [row.date, row.date === current ? E('small', { class: 'th-today-label' }, '今天') : ''])];
			interfaces.forEach(function(i) {
				var data = row.interfaces[i.device];
				cells.push(E('td', { class: 'th-rx-text' }, data ? self.format(data.rx) : '—'),
					E('td', { class: 'th-tx-text' }, data ? self.format(data.tx) : '—'));
			});
			var total = history.total(row, interfaces.map(function(i) { return i.device; }));
			cells.push(E('td', {}, total.available ? self.format(total.rx + total.tx) : '—'));
			return E('tr', { class: row.date === current ? 'th-row-today' : '' }, cells);
		});
		if (!body.length) body.push(E('tr', {}, E('td', { colspan: header.length, class: 'th-empty' }, '当前范围没有记录')));
		return E('section', { class: 'th-panel th-table-panel' }, [
			E('div', { class: 'th-panel-heading' }, [E('h3', { class: 'th-section-title' }, [icon('table'), '每日明细']),
				E('span', { class: 'th-meta' }, '按日期倒序 · 每页 ' + size + ' 天')]),
			E('div', { class: 'th-table-scroll' }, E('table', { class: 'table th-table' }, [E('thead', {}, E('tr', {}, header)), E('tbody', {}, body)])),
			E('div', { class: 'th-pager' }, [E('span', {}, '共 ' + rows.length + ' 天 · 第 ' + (this.page + 1) + ' / ' + pages + ' 页'),
				E('button', { class: 'cbi-button', disabled: this.page === 0, click: function() { self.page--; self.paint(); } }, '上一页'),
				E('button', { class: 'cbi-button', disabled: this.page === pages - 1, click: function() { self.page++; self.paint(); } }, '下一页')])]);
	},

	importCsv: function() {
		if (!this.data.model || this.importing) return;
		var self = this, parsed = null, reading = 0;
		var preview = E('p', { role: 'status' }, '尚未选择文件。');
		var error = E('p', { class: 'th-notice', role: 'alert' });
		var cancel = E('button', { class: 'cbi-button', click: ui.hideModal }, '取消');
		var input = E('input', { type: 'file', accept: '.csv,text/csv', change: function() {
			var file = this.files && this.files[0], version = ++reading;
			parsed = null; apply.disabled = true; error.textContent = '';
			if (!file) return;
			if (file.size > 8388608) { error.textContent = 'CSV 最大支持 8 MiB。'; return; }
			return file.text().then(function(content) {
				if (version !== reading) return;
				parsed = history.parseCsv(content, self.data.model.interfaces);
				var existing = Object.create(null), overlap = 0;
				self.data.model.rows.forEach(function(row) {
					Object.keys(row.interfaces).forEach(function(device) { existing[row.date + '/' + device] = true; });
				});
				parsed.records.forEach(function(record) { if (existing[record.date + '/' + record.device]) overlap++; });
				preview.textContent = parsed.records.length + ' 条网卡日记录，日期 ' + parsed.records[0].date + ' 至 ' + parsed.records[parsed.records.length - 1].date +
					'，下载 ' + self.format(parsed.rx) + '，上传 ' + self.format(parsed.tx) + '。其中 ' + overlap + ' 条与现有网卡日期重叠，确认导入后会逐项相加。';
				apply.disabled = false;
			}).catch(function(e) { if (version === reading) { parsed = null; error.textContent = e.message; } });
		}});
		var apply = E('button', { class: 'cbi-button cbi-button-positive', disabled: true, click: function() {
			if (!parsed || self.importing) return;
			self.importing = true; apply.disabled = true; cancel.disabled = true; input.disabled = true;
			self.importButton.disabled = true; self.refreshButton.disabled = true; error.textContent = '';
			var chunks = history.importChunks(parsed.records), token;
			function execute(args) {
				return fs.exec('/usr/libexec/traffic-history-import', args).then(function(result) {
					if (result.code !== 0) throw new Error((result.stderr || result.stdout || '路由器未能完成导入').trim());
					return (result.stdout || '').trim();
				});
			}
			return execute(['begin']).then(function(value) {
				token = value;
				return chunks.reduce(function(chain, chunk, index) {
					return chain.then(function() { return execute(['append', token, String(index), chunk]); });
				}, Promise.resolve());
			}).then(function() { return execute(['commit', token, String(chunks.length)]); }).then(function() {
				token = null;
				// Commit has succeeded even if the subsequent read fails.
				parsed = null; ui.hideModal();
				self.importing = false;
				ui.addNotification(null, E('p', {}, '历史流量已导入并叠加。相同内容再次导入会被拒绝。'), 'info');
				return self.refresh(true);
			}).catch(function(e) {
				error.textContent = /already been imported/.test(e.message) ? '这些记录已经导入过，已阻止重复叠加。' : '导入失败：' + e.message;
				if (token) return execute(['abort', token]).catch(function() {});
			}).finally(function() {
				self.importing = false; apply.disabled = !parsed; cancel.disabled = false; input.disabled = false;
				self.importButton.disabled = false; self.refreshButton.disabled = false;
			});
		}}, '导入并叠加');
		ui.showModal('导入历史流量', [
			E('div', { class: 'traffic-history th-import' }, [
				E('p', { class: 'th-eyebrow' }, 'IMPORT CSV'),
				E('p', { class: 'th-import-lead' }, '选择本插件导出的 CSV 文件。旧版导出文件也可以导入。'),
				E('label', { class: 'th-import-picker' }, [E('span', {}, 'CSV 文件'), input]),
				E('p', { class: 'th-import-note' }, '单个文件最大 8 MiB。'),
				E('p', { class: 'th-import-note' }, '导入数据会持久保存。'),
				E('p', { class: 'th-import-note' }, '导入按日期和网卡与现有历史逐项相加。'),
				E('p', { class: 'th-import-note' }, '重复导入相同内容会被拒绝。导入不改变实时计数。'),
				preview, error]),
			E('div', { class: 'traffic-history th-modal-actions' }, [cancel, apply])]);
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