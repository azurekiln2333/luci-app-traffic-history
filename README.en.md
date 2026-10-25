# luci-app-traffic-history

[简体中文](README.md) | [繁體中文](README.zh-TW.md) | [English](README.en.md)

Daily traffic history plugin for OpenWrt / LuCI. The plugin uses vnStat 2 to record interface traffic on the router locally. History survives a router reboot. Open **状态 → 每日流量** (Status → Daily Traffic). UI labels use Simplified Chinese. Current version is 1.4.0-1.

## Features

- Reports daily upload and download per real uplink. Default uplinks are WAN `eth0` and cellular `wwand0`.
- The top of the page shows today's total. The top also shows upload, download, and usage share for WAN and cellular.
- The page provides a daily trend, a daily table, a month total, a selected-range total, and per-interface lifetime totals.
- The page uses 4px small corners, thin borders, and consistent download / upload colors. The page supports mobile layout and LuCI dark mode.
- The page supports the last 7 / 30 / 90 days and all records. The page supports interface filter, paging, CSV export, and additive CSV import.
- The page supports GB / GiB unit switch. The page saves the refresh interval, the default date range, and the live section switch.
- The live section reads current interface counters. The live section computes rates from two samples. Frequent refresh does not add database writes.
- The plugin does not require an open browser. The plugin does not use an external statistics service.

## Install

Works on OpenWrt that uses **opkg / IPK**. Depends on `luci-base`, `rpcd-mod-file`, and `vnstat2`. Scripts and the page are `all` architecture. The system package feed provides the vnStat 2 binary for your architecture.

```sh
opkg update
opkg install /tmp/luci-app-traffic-history_1.4.0-1_all.ipk
```

The background service starts automatically after install. Open **状态 → 每日流量** to view the page. If the menu does not update immediately, log in to LuCI again and press Ctrl+F5.

The plugin does not support direct install with the APK package manager.

## Page data range

**Today's traffic** is at the top of the page. Today's traffic always shows all configured uplinks. Each interface computes upload and download from today's daily record. The page also shows today's total in one card. With no record for today the page shows `—` and `暂无记录`. When the plugin really collected zero traffic the page shows `0 B`.

The **history** filter below controls the month total, the range total, the lifetime total, the daily trend, the daily table, and CSV export. The today area, the live area, and the bottom lifetime totals always show all uplinks.

After upgrade, a retained old `4G` label shows as `移动数据` on the page and in new CSV exports. An old `4G` CSV still matches that uplink. Other custom labels stay unchanged.

## Counting rules and persistence

The database is at `/etc/traffic-history/vnstat.db`. The database should sit on the persistent overlay partition. The default configuration tracks two uplinks. It excludes LAN bridges and TUN interfaces.

The plugin records the whole interface byte counters. The record includes the router's own traffic and network overhead. The record is not the same as an operator bill. The record is not the same as browser-only usage.

The plugin groups by natural day in the router local timezone. The default page timezone is `Asia/Shanghai`. vnStat updates every 10 seconds. vnStat saves every minute. A normal service stop saves the data. A sudden power loss can lose about the last minute not yet written to disk. Daily, monthly, and yearly records have no retention limit by default.

The plugin counts from the moment monitoring is enabled. The plugin cannot restore earlier daily traffic. The chart shows at most the last 90 recorded dates in the selected range. The table and CSV keep all records in that range. A missing interface date shows `—`. The plugin does not invent history.

## Live versus history

Daily history reads the saved database. Daily history lags by about one minute at most. The live section reads interface counters directly. The live section updates on every refresh. The live rate is the average between two reads. The first open waits for one refresh. The page refreshes every 5 seconds by default.

The interface overview counters cover all traffic since the current interface start or rebuild. This plugin's daily history only adds the increase after recording is enabled. For example, an interface already has 154 GB received and 491 GB sent. The plugin was enabled in the afternoon. The tens of GB in history are only the upload and download recorded after the afternoon start. This is not data loss. The first day is not a full day.

The live interface counter can be compared with the interface overview. The live counter resets to zero when the interface rebuilds or the router reboots.

## Page settings

Click `设置` in the top-right corner of the page. Save the following options. The plugin writes the settings to `/etc/config/traffic_history`. The settings survive reopening the page and a router reboot.

| Option | Default | Effect |
| --- | --- | --- |
| Traffic unit | Decimal GB | 1000-based kB / MB / GB, or 1024-based KiB / MiB / GiB. |
| Page refresh interval | 5 seconds | Choose 5, 10, 15, 30, 60, 120, or 300 seconds. Controls the web read rate. |
| Default date range | Last 30 days | Used when the page opens again. Choose 7 / 30 / 90 days or all. |
| Live traffic | Shown | Shows the current interface counters and the sampled average rate. |
| Page timezone | Asia/Shanghai | Controls the page date range and time display. It should match the system timezone. |

`GB = 1000³` bytes. `GiB = 1024³` bytes. `1 GiB ≈ 1.074 GB`. The unit switch affects display only. The unit switch does not change the database. CSV always uses raw bytes. The page refresh interval does not change background counting or disk writes. The page refresh interval does not restart network services.

The database is runtime data listed in no package manifest. Uninstalling the plugin does not delete history. Before a system upgrade or reflash, back up `/etc/traffic-history/` and `/etc/config/traffic_history` separately. Do not copy the SQLite database while the daemon runs. Stop the `traffic_history` service first. Copy the whole directory. Then start the service.

## Adding other interfaces

Edit the `interface` section in `/etc/config/traffic_history`.

```uci
config interface 'wan'
    option device 'eth0'
    option label 'WAN'

config interface 'cellular'
    option device 'wwand0'
    option label '移动数据'
```

`device` must be the real interface name. `device` is not the LuCI logical interface name. After saving, run `/etc/init.d/traffic_history restart`.

The page counts the same device only once. A new device records from the moment it is added. The history of an old device stays in the database. Add it back to the settings to view it again. Do not add both the physical interface and its bridge or TUN interface for the same traffic path.

If the router is not in the China timezone, check the system timezone as well. Change `main.timezone` to the matching IANA timezone name. That option controls the page date range only. The background groups by the system local timezone.

## CSV import and export

Click `导入 CSV` in the top-right corner. Select a file. Check the dates, the record count, the upload and download totals, and the overlap count with existing records. Then click `导入并叠加`.

- Use a CSV exported by this plugin. Byte counts must be nonnegative integers. The plugin supports old CSVs with only the WAN / `移动数据` labels. The plugin accepts the old `4G` label. A new header carries the real interface name. A renamed label still matches. An old CSV matches by label. Labels must be unique. The interface in the file must already be configured.
- The plugin adds item by item by "date + real interface name". For example, an existing record has 100 download and 20 upload bytes. The import has 50 download and 5 upload bytes for the same date and interface. The result is 150 download and 25 upload bytes. A new date joins directly. A blank interface date stays missing. The total columns serve validation only.
- The import adds separate traffic. Importing the current history back also adds the same traffic again. The plugin refuses a second import of an identical record set. Renaming the file, reordering rows, or changing labels does not bypass the duplicate check. After splitting the file or changing record content, confirm manually that no duplicate exists.
- Dates keep the natural day from the CSV. The plugin does not convert timezones. The limit is 8 MiB and 100000 interface-day records per import. The upload splits into chunks automatically. The plugin commits once after it validates the whole file.
- The plugin persists imported data and duplicate markers at `/etc/traffic-history/imports.tsv`. The data before the last successful import is at `imports.tsv.bak`. Backing up the whole `/etc/traffic-history/` directory keeps both the vnStat raw records and the imported records.

The chart, the table, the today / month / range totals, the per-interface lifetime totals, and later CSV exports all include imported data. The live interface counters and the collection process keep working independently. An export file contains only the current date range and interfaces. To export all daily records, select `全部记录` and all uplinks first.

## Service and procd fix

An older version did not pass an instance name when it called `procd_open_instance`. A procd version that runs `shift` directly then reported `shift count out of range`. Version 1.2.0 uses the `main` instance explicitly. A reload also names the same instance.

`ubus call service delete ... (Not found)` means the service to delete was not registered at that moment. An unconditional `restart` on first install triggered it. Version 1.2.0 runs `restart` when the service runs. A first install runs `start`. This error alone does not mean the plugin deleted the traffic database.

## Local build and checks

The build needs Python 3 and Node.js. The backend regression check also needs a POSIX shell and basic tools such as awk. On Windows you can use Git Bash or WSL. The build needs no cross compiler.

Run these commands to check the docs, run the tests, and build.

```sh
python scripts/ste-lint-zh.py --selftest
python scripts/ste-lint-zh.py --instructions README.md README.zh-TW.md
node tests/core.cjs
node tests/view.cjs
sh tests/backend.sh
python scripts/build_ipk.py
python tests/package.py
```

The output goes to `release/`. The build also writes a SHA256 file. The build script packs only this project's `root/` and `htdocs/`. The build script normalizes Unix modes and line endings. The build script ships no router password, database, or subscription data. A pinned build supports `SOURCE_DATE_EPOCH`. The build writes a reproducible archive by default.

## Local UI preview

To preview the interface on a computer, run:

```sh
node scripts/preview_ui.cjs
```

Open `http://127.0.0.1:8765/` in a browser. Use `/?theme=dark` for the dark example. Use `/?case=missing` for the missing-record example.

The local preview uses the real page code and sample data. The local preview does not connect to a router. The optional LuCI Bootstrap base style sits at `artifacts/ui/luci-bootstrap.css`. Without it, the preview falls back to browser base styles. The preview script and sample data do not go into the IPK.

With `preview_ui.cjs` running, you can run the browser regression check:

```sh
npm install --no-save --prefix artifacts/ui-tools playwright
node tests/ui.cjs
```

The check uses `artifacts/ui-tools/node_modules/playwright`. Override the default with `PLAYWRIGHT_MODULE` or `CHROME_PATH`. The check is optional. Screenshots go to `artifacts/ui/`.

You can also place this directory into an OpenWrt SDK at `package/luci-app-traffic-history`. Then run:

```sh
make package/luci-app-traffic-history/compile V=s
```

## Directory layout

```text
htdocs/luci-static/resources/   LuCI page, statistics model, and stylesheet
root/etc/config/                Uplink configuration
root/etc/init.d/                procd background service
root/etc/traffic-history/       Dedicated vnStat config (runtime database lives here too)
root/usr/libexec/               JSON reader, CSV import backend, and install init
root/usr/share/traffic-history/ Import validation, merge, and JSON serialization
root/usr/share/luci/menu.d/     Status menu entry
root/usr/share/rpcd/acl.d/      History read access and separate import write access
scripts/                        IPK packaging and local UI preview
tests/                          Counting rules, package layout, and browser regression checks
```

Commit the source to GitHub. Upload the IPK and the SHA256 file to a Release. `release/`, the database, and test snapshots stay out of Git by default.

A GitHub Actions workflow is provided. It checks and packages automatically after you push source. Download the IPK and the SHA256 file from the Artifacts of the matching run. The workflow does not connect to your router.

## Field test and verification

Field test: on 2026-10-11 the IPK was installed on Kwrt 25.12-SNAPSHOT / x86_64 with vnStat 2.13. The background monitored `eth0` (WAN) and `wwand0` (cellular). The database sat on the persistent overlay. The boot autostart entry was confirmed. The first records start at 14:37:46 (Beijing time) that day. The first records exclude the earlier interface counters.

Field test: after only stopping and restarting the `traffic_history` service, both interfaces kept their stored daily records and totals. Later snapshots kept growing. The field test did not reboot the whole router. The field test did not change the network, firewall, mosdns, or OpenClash. The page JS HTTP read and content consistency check passed. The LuCI page showed real data.

With field snapshots available, you can run `node tests/router.cjs artifacts`. That command checks the save on a normal stop, the retention after a service restart, and the later growth. The snapshots live only in the Git-ignored `artifacts/` directory. Git ignores that directory by default. The snapshots do not go to GitHub.

Version 1.4.0-1 was not tested on a router. Version 1.4.0-1 passes local automated checks only. The local checks cover the counting rules, browser layout and interactions, the import backend, and the package layout. Version 1.4.0-1 makes no new router field-test claim.

## License

MIT License. See `LICENSE`.