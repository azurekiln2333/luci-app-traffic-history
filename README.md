# luci-app-traffic-history

OpenWrt / LuCI 每日流量历史插件。使用 vnStat 2 在路由器本地持续记录网卡流量，重启后保留历史；页面位于 **状态 → 每日流量**。

## 功能

- 按实际出口统计每天的上传、下载，默认是 WAN `eth0` 和 4G `wwand0`。
- 每日趋势、每日明细、今日 / 本月 / 所选范围汇总及各出口历史累计。
- 最近 7 / 30 / 90 天、全部记录，以及按出口筛选、分页和 CSV 导出。
- GB / GiB 单位切换，可保存页面刷新间隔、默认日期范围、实时区开关和页面时区。
- 实时区读取当前网卡计数，按两次采样计算收发速率，不因频繁刷新增加数据库写盘。
- 不依赖浏览器持续打开，不接入外部统计服务。

## 安装

适用于使用 **opkg / IPK** 的 OpenWrt，依赖 `luci-base`、`rpcd-mod-file`、`vnstat2`。脚本和页面为 `all` 架构，vnStat 2 由系统软件源提供对应架构的二进制。

```sh
opkg update
opkg install /tmp/luci-app-traffic-history_1.1.0-1_all.ipk
```

安装后后台服务自动启用。进入状态 → 每日流量；如果菜单没有立即更新，重新登录 LuCI 并按 Ctrl+F5。不支持 APK 包管理器直接安装此 IPK。

## 统计口径和持久化

数据库：`/etc/traffic-history/vnstat.db`，应位于持久化 overlay 分区，不是 `/tmp`。默认只跟踪两个出口，不重复统计 LAN 桥、TUN 等内部路径；记录的是整个网卡的收发字节，包含路由器自身通信和网络开销，不等同于运营商账单或仅浏览器使用量。

按路由器当地时区的自然日分组；当前默认页面时区为 `Asia/Shanghai`。vnStat 每 10 秒更新，每分钟保存，正常停止服务会保存；突然断电可能损失最后约一分钟尚未写盘的数据。日/月/年记录默认不设保留期限。页面默认每 5 秒刷新：每日历史读取已保存的数据库，所以最多约延迟一分钟；实时区直接读取网卡计数，每次刷新都会更新。实时速率是两次读取间的平均值，首次打开需等待一次刷新。

从启用监控时开始累计，无法还原此前每天的流量。图表最多展示所选范围最近 90 个有记录的日期，表格和 CSV 保留该范围全部记录；缺失的网卡日期显示 `—`，不伪造历史。

接口概览的收发计数通常覆盖网卡本次启动或重建以来的全部流量，本插件每日历史只累计启用记录后的增量。例如接口已有 154 GB 接收、491 GB 发送，插件下午才启用，那么历史显示的几十 GB 只是下午启用后记录的上传与下载，不是数据丢失。首次当天不满一天；实时区的网卡累计量可以和接口概览对照，但它本身会随网卡重建或重启归零。

## 页面设置

点击页面右上角 **设置**，保存以下选项；设置写入 `/etc/config/traffic_history`，重新打开页面及路由器重启后保留：

| 选项 | 默认值 | 作用 |
| --- | --- | --- |
| 流量单位 | 十进制 GB | 1000 进制的 kB / MB / GB，或 1024 进制的 KiB / MiB / GiB。 |
| 页面刷新间隔 | 5 秒 | 可选 5、10、15、30、60、120、300 秒；控制网页读取频率。 |
| 默认日期范围 | 最近 30 天 | 再次打开页面时使用，可选 7 / 30 / 90 天或全部。 |
| 实时流量 | 显示 | 显示网卡本次启动计数及采样平均速率。 |
| 页面时区 | Asia/Shanghai | 控制页面的日期范围与时间显示，应与系统时区一致。 |

`GB = 1000³` 字节，`GiB = 1024³` 字节，因此 `1 GiB ≈ 1.074 GB`。切换单位只影响显示，不改数据库，CSV 始终使用原始字节。页面刷新间隔不改变后台统计或写盘频率，也不会重启网络服务。

数据库是未列入包清单的运行数据，插件卸载不会主动删除历史。系统升级/重刷之前，应单独备份 `/etc/traffic-history/` 和 `/etc/config/traffic_history`。不要在 daemon 运行时直接复制 SQLite 数据库；先停止 `traffic_history` 服务，复制整个目录，再启动。

## 配置其他网卡

编辑 `/etc/config/traffic_history` 的 `interface` 段：

```uci
config interface 'wan'
    option device 'eth0'
    option label 'WAN'

config interface 'cellular'
    option device 'wwand0'
    option label '4G'
```

`device` 必须是实际网卡名，不是 LuCI 的逻辑接口名。保存后运行 `/etc/init.d/traffic_history restart`。相同设备在页面只计一次；新增设备从加入时开始记录。旧设备的历史仍在数据库中，重新加入配置即可查看。不要把同一路流量经过的物理网卡和其桥接/TUN 接口同时相加。

如果路由器不在中国时区，应同时确认系统时区，并修改 `main.timezone` 为对应的 IANA 时区名；该选项只控制页面日期范围，后台按系统当地时区分组。

## 本地构建与检查

仅需要 Python 3 和 Node.js，不需要交叉编译器：

```sh
node tests/core.cjs
node tests/view.cjs
python scripts/build_ipk.py
python tests/package.py
```

输出在 `release/`，同时生成 SHA256。构建脚本只打包本项目的 `root/`、`htdocs/`，统一 Unix 权限和换行，不包含路由器密码、数据库或订阅信息。固定版本的构建支持 `SOURCE_DATE_EPOCH`，默认生成可重复的归档。

也可以将本目录放入 OpenWrt SDK 的 `package/luci-app-traffic-history`，执行：

```sh
make package/luci-app-traffic-history/compile V=s
```

## 目录

```text
htdocs/luci-static/resources/   LuCI 页面、统计模型和样式
root/etc/config/               统计出口配置
root/etc/init.d/               procd 后台服务
root/etc/traffic-history/      vnStat 独立配置（运行时数据库也在这里）
root/usr/libexec/              只读 JSON 接口及安装初始化
root/usr/share/luci/menu.d/    状态菜单入口
root/usr/share/rpcd/acl.d/     最小读取权限
scripts/                      IPK 打包脚本
tests/                        数据口径和包结构检查
```

建议把源码提交 GitHub，IPK 和校验文件上传到 Release；`release/`、数据库及测试快照默认不进入 Git。

已提供 GitHub Actions 工作流：上传源码后自动检查并打包，在对应运行的 Artifacts 中下载 IPK 和 SHA256 文件。它不会连接你的路由器。

## 当前路由器实测

2026-10-11 在 Kwrt 25.12-SNAPSHOT / x86_64、vnStat 2.13 上完成 IPK 安装。后台实际监控 `eth0`（WAN）和 `wwand0`（4G）；数据库位于持久化 overlay，开机自启入口已确认。首批记录从当天 **14:37:46（北京时间）**开始，不包含此前的网卡累计量。

仅停止并重新启动 `traffic_history` 服务后，两块网卡的已落盘日记录和总量完全保留，后续快照继续增长；未重启整台路由器，也未修改网络、防火墙、mosdns 或 OpenClash。页面 JS 的 HTTP 读取和内容一致性检查通过，LuCI 页面已显示真实数据。

有实测快照时，可以运行 `node tests/router.cjs artifacts`，检查正常停止时的保存、服务重启后的保留和后续增长；快照只存放在被 Git 忽略的 `artifacts/`，不会上传 GitHub。

MIT License。
