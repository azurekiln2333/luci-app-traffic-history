# luci-app-traffic-history

[简体中文](README.md) | [繁體中文](README.zh-TW.md) | [English](README.en.md)

OpenWrt / LuCI 每日流量历史插件。插件用 vnStat 2 在路由器本地记录网卡流量。路由器重启后历史保留。页面位于 **状态 → 每日流量**。当前版本 1.4.0-1。

## 功能

- 按实际出口统计每天的上传与下载。默认出口为 WAN `eth0` 和移动数据 `wwand0`。
- 页面顶部显示今日合计。页面顶部同时显示 WAN 与移动数据的上传、下载和用量占比。
- 页面提供每日趋势、每日明细、本月汇总、所选范围汇总和各出口历史累计。
- 页面使用 4px 小圆角、细边框和统一的下载 / 上传配色。页面支持手机布局和 LuCI 深色模式。
- 页面支持最近 7 / 30 / 90 天和全部记录。页面支持按出口筛选、分页、CSV 导出和导入叠加。
- 页面支持 GB / GiB 单位切换。页面可保存刷新间隔、默认日期范围和实时区开关。
- 实时区读取当前网卡计数。实时区按两次采样计算速率。频繁刷新不增加数据库写盘。
- 插件不依赖浏览器持续打开。插件不接入外部统计服务。

## 安装

适用于使用 **opkg / IPK** 的 OpenWrt。依赖 `luci-base`、`rpcd-mod-file` 和 `vnstat2`。脚本和页面为 `all` 架构。vnStat 2 由系统软件源提供对应架构的二进制。

```sh
opkg update
opkg install /tmp/luci-app-traffic-history_1.4.0-1_all.ipk
```

安装后后台服务自动启用。进入 **状态 → 每日流量** 查看页面。菜单没有立即更新时，请重新登录 LuCI。再按 Ctrl+F5。

本插件不支持 APK 包管理器直接安装。

## 页面数据范围

**今日流量** 位于页面顶部。今日流量始终显示所有已配置出口。每块网卡按今日的日记录分别计算上传和下载。页面同时显示今日合计。没有今日记录时显示 `—` 和“暂无记录”。确实采集到零流量时显示 `0 B`。

下方 **历史统计** 的出口与日期筛选控制本月汇总、范围汇总、历史汇总、每日趋势、每日明细和 CSV 导出。今日区域、实时区域和底部出口累计始终显示所有出口。

升级后，保留的旧标签 `4G` 会在页面和新导出的 CSV 中显示为“移动数据”。旧版 `4G` CSV 仍可匹配该出口。其他自定义标签保持原样。

## 统计口径与持久化

数据库位于 `/etc/traffic-history/vnstat.db`。数据库应位于持久化 overlay 分区。默认配置只跟踪两个出口。默认配置不统计 LAN 桥和 TUN 网卡。

插件记录整个网卡的收发字节。记录包含路由器自身通信和网络开销。记录不等同于运营商账单。记录不等同于仅浏览器使用量。

插件按路由器当地时区的自然日分组。默认页面时区为 `Asia/Shanghai`。vnStat 每 10 秒更新。vnStat 每分钟保存。正常停止服务会保存。突然断电可能损失最后约一分钟尚未写盘的数据。日 / 月 / 年记录默认不设保留期。

插件从启用监控时开始累计。插件无法还原此前每天的流量。图表最多显示所选范围最近 90 个有记录的日期。表格和 CSV 保留该范围全部记录。缺失的网卡日期显示 `—`。插件不伪造历史。

## 实时与历史差异

每日历史读取已保存的数据库。每日历史最多约延迟一分钟。实时区直接读取网卡计数。实时区每次刷新都会更新。实时速率是两次读取间的平均值。首次打开需等待一次刷新。页面默认每 5 秒刷新。

接口概览的收发计数覆盖网卡本次启动或重建以来的全部流量。本插件每日历史只累计启用记录后的增量。例如接口已有 154 GB 接收和 491 GB 发送。插件下午才启用。历史显示的几十 GB 只是下午启用后记录的上传与下载。这不是数据丢失。首次当天不满一天。

实时区的网卡累计量可以和接口概览对照。实时区累计量会随网卡重建或重启归零。

## 页面配置

点击页面右上角 `设置`。保存以下选项。配置写入 `/etc/config/traffic_history`。重新打开页面及路由器重启后保留。

| 选项 | 默认值 | 作用 |
| --- | --- | --- |
| 流量单位 | 十进制 GB | 1000 进制的 kB / MB / GB，或 1024 进制的 KiB / MiB / GiB。 |
| 页面刷新间隔 | 5 秒 | 可选 5、10、15、30、60、120、300 秒。控制网页读取频率。 |
| 默认日期范围 | 最近 30 天 | 再次打开页面时使用。可选 7 / 30 / 90 天或全部。 |
| 实时流量 | 显示 | 显示网卡本次启动计数及采样平均速率。 |
| 页面时区 | Asia/Shanghai | 控制页面的日期范围与时间显示。应与系统时区一致。 |

`GB = 1000³` 字节。`GiB = 1024³` 字节。`1 GiB ≈ 1.074 GB`。切换单位只影响显示。切换单位不改数据库。CSV 始终使用原始字节。页面刷新间隔不改变后台统计或写盘频率。页面刷新间隔不重启网络服务。

数据库是未列入包清单的运行数据。插件卸载不会主动删除历史。系统升级或重刷之前，应单独备份 `/etc/traffic-history/` 和 `/etc/config/traffic_history`。不要在 daemon 运行时直接复制 SQLite 数据库。先停止 `traffic_history` 服务。复制整个目录。再启动服务。

## 添加其他网卡

编辑 `/etc/config/traffic_history` 的 `interface` 段。

```uci
config interface 'wan'
    option device 'eth0'
    option label 'WAN'

config interface 'cellular'
    option device 'wwand0'
    option label '移动数据'
```

`device` 必须是实际网卡名。`device` 不是 LuCI 的逻辑接口名。保存配置文件。运行 `/etc/init.d/traffic_history restart`。

相同设备在页面只计一次。新增设备从加入时开始记录。旧设备的历史仍在数据库中。重新加入配置即可查看。不要同时相加同一路流量的物理网卡。也不要同时相加桥接或 TUN 接口。

如果路由器不在中国时区，应同时检查系统时区。请把 `main.timezone` 改为对应的 IANA 时区名。该选项只控制页面日期范围。后台按系统当地时区分组。

## CSV 导入与导出

点击右上角 `导入 CSV`。选择文件。检查日期、记录数、上传下载总量和与现有记录重叠的数量。再点击 `导入并叠加`。

- 请使用本插件导出的 CSV。字节数必须是非负整数。支持旧版只有 WAN / 移动数据标签的 CSV。兼容旧 `4G` 标签。新版表头包含实际网卡名。修改标签后仍可匹配。旧版按标签匹配。标签必须唯一。文件中的网卡需已配置。
- 插件按“日期 + 实际网卡名”逐项相加。例如原记录下载 100、上传 20 字节。导入同一天同网卡下载 50、上传 5 字节。结果为下载 150、上传 25 字节。新日期直接加入。空白网卡日期保持缺失。合计列仅用于检查。
- 导入用于补加独立流量。把当前已有的历史导回也会增加相同流量。整组记录内容相同时会拒绝再次导入。修改文件名、行顺序或标签不会绕过去重。拆分文件或改变记录内容后需自行确认没有重复。
- 日期保留 CSV 中的自然日。插件不做时区换算。单次最大 8 MiB 和 100000 条网卡日记录。上传自动分块。整个文件检查完成后一次提交。
- 导入数据和去重标记持久保存在 `/etc/traffic-history/imports.tsv`。上次成功导入前的数据保存在 `imports.tsv.bak`。备份整个 `/etc/traffic-history/` 目录即可同时保留 vnStat 原始记录和导入记录。

图表、表格、今日 / 本月 / 范围汇总、各网卡累计及后续 CSV 导出都包含导入的数据。实时网卡计数和采集进程继续独立工作。导出文件只包含当前选择的日期范围和网卡。导出全部记录前，请选择“全部记录”和全部出口。

## 服务与 procd 修复

旧版在调用 `procd_open_instance` 时没有传实例名。遇到会直接运行 `shift` 的 procd 版本会提示 `shift count out of range`。1.2.0 改为显式使用 `main` 实例。重载时也指定同一实例。

`ubus call service delete ... (Not found)` 表示准备删除的服务当时未注册。首次安装无条件运行 `restart` 会触发它。1.2.0 在服务运行时运行 `restart`。首次安装运行 `start`。这条错误本身不代表插件删除了流量数据库。

## 本地构建与检查

构建需要 Python 3 和 Node.js。后台回归检查另需 POSIX shell 和 awk。Windows 可以使用 Git Bash 或 WSL。构建不需要交叉编译器。

运行以下命令完成文档检查、测试和打包。

```sh
python scripts/ste-lint-zh.py --selftest
python scripts/ste-lint-zh.py --instructions README.md README.zh-TW.md
node tests/core.cjs
node tests/view.cjs
sh tests/backend.sh
python scripts/build_ipk.py
python tests/package.py
```

输出在 `release/`。构建同时写出 SHA256。构建脚本只打包本项目的 `root/` 和 `htdocs/`。构建脚本统一 Unix 权限和换行。构建脚本不包含路由器密码、数据库或订阅信息。固定版本的构建支持 `SOURCE_DATE_EPOCH`。构建默认写出可重复的归档。

## 本地界面预览

在电脑上预览界面时运行：

```sh
node scripts/preview_ui.cjs
```

浏览器打开 `http://127.0.0.1:8765/`。深色示例使用 `/?theme=dark`。缺失记录示例使用 `/?case=missing`。

预览服务运行时，可运行浏览器回归检查：

```sh
npm install --no-save --prefix artifacts/ui-tools playwright
node tests/ui.cjs
```

该检查依赖 `artifacts/ui-tools/node_modules/playwright`。可用 `PLAYWRIGHT_MODULE` 或 `CHROME_PATH` 覆盖默认路径。此检查可选。截图写入 `artifacts/ui/`。

本地预览使用真实页面代码和示例数据。本地预览不连接路由器。可选的 LuCI Bootstrap 基础样式放在 `artifacts/ui/luci-bootstrap.css`。未提供时使用浏览器基础样式。预览脚本和示例数据不打入 IPK。

也可以把本目录放入 OpenWrt SDK 的 `package/luci-app-traffic-history` 目录。然后运行：

```sh
make package/luci-app-traffic-history/compile V=s
```

## 目录结构

```text
htdocs/luci-static/resources/   LuCI 页面、统计模型和样式
root/etc/config/                统计出口配置
root/etc/init.d/                procd 后台服务
root/etc/traffic-history/       vnStat 独立配置（运行时数据库也在这里）
root/usr/libexec/               JSON 读取、CSV 导入后端及安装初始化
root/usr/share/traffic-history/ 导入检查、叠加及 JSON 序列化
root/usr/share/luci/menu.d/     状态菜单入口
root/usr/share/rpcd/acl.d/      历史读取及独立的导入写权限
scripts/                        IPK 打包及本地界面预览
tests/                          数据口径、包结构和浏览器回归检查
```

建议把源码提交 GitHub。IPK 和 SHA256 文件上传到 Release。`release/`、数据库及测试快照默认不进入 Git。

GitHub Actions 工作流已提供。上传源码后自动检查并打包。在对应运行的 Artifacts 中下载 IPK 和 SHA256 文件。工作流不连接你的路由器。

## 实测与验证

历史实测：2026-10-11 在 Kwrt 25.12-SNAPSHOT / x86_64 和 vnStat 2.13 上完成 IPK 安装。后台实际监控 `eth0`（WAN）和 `wwand0`（移动数据）。数据库位于持久化 overlay。开机自启入口已确认。首批记录从当天 14:37:46（北京时间）开始。首批记录不包含此前的网卡累计量。

历史实测：仅停止并重新启动 `traffic_history` 服务。重启后两块网卡的已落盘日记录和总量完全保留。后续快照继续增长。历史实测未重启整台路由器。历史实测未修改网络、防火墙、mosdns 或 OpenClash。页面 JS 的 HTTP 读取和内容一致性检查通过。LuCI 页面已显示真实数据。

有实测快照时，可以运行 `node tests/router.cjs artifacts`。该命令检查正常停止时的保存、服务重启后的保留和后续增长。快照只存放在 `artifacts/` 目录。Git 默认忽略该目录。快照不会上传 GitHub。

本版本（1.4.0-1）未在路由器实测。本版本只通过本地自动化检查。本地检查覆盖数据口径、页面交互、导入后端和包结构。本版本没有新的路由器实测声明。

## 许可证

MIT License。详见 `LICENSE`。