# luci-app-traffic-history

[簡體中文](README.md) | [繁體中文](README.zh-TW.md) | [English](README.en.md)

OpenWrt / LuCI 的每日流量歷史外掛。目前版本 1.4.0-1。外掛用 vnStat 2 在本機持續記錄網卡流量。路由器重啟後，歷史仍然保留。頁面位於 **狀態 → 每日流量**。

## 功能

- 依實際出口統計每天的上傳與下載。預設出口是 WAN `eth0` 與行動數據 `wwand0`。
- 頂部顯示今日合計。它也顯示 WAN、行動數據的上傳、下載與占比。
- 頁面還有 `每日趋势`、`每日明细`、`本月累计`、`所选日期范围`、`历史累计`，以及各出口的累計。
- 介面用 4px 小圓角與細邊框。下載與上傳各有固定配色。頁面支援手機版面與 LuCI 深色模式。
- 日期範圍可選最近 7、30、90 天或全部記錄。可依出口篩選、分頁、匯出 CSV、匯入並疊加。
- 單位可切換 GB 與 GiB。頁面重新整理間隔、預設日期範圍、即時區開關與頁面時區都能保存。
- 即時區讀取目前網卡計數。它依兩次取樣計算收發速率。頻繁重新整理不會增加資料庫寫入。
- 外掛不要求瀏覽器持續開啟。外掛也不連線外部統計服務。

## 安裝

本外掛適用於使用 **opkg / IPK** 的 OpenWrt。它依賴 `luci-base`、`rpcd-mod-file` 與 `vnstat2`。腳本與頁面是 `all` 架構。vnStat 2 由系統軟體源提供對應架構的執行檔。

```sh
opkg update
opkg install /tmp/luci-app-traffic-history_1.4.0-1_all.ipk
```

安裝後，背景服務會自動啟用。請進入 **狀態 → 每日流量**。若選單沒有立即更新，請重新登入 LuCI。再按 Ctrl+F5。外掛不支援用 APK 套件管理員直接安裝這個 IPK。

## 頁面與資料範圍

`今日流量` 區位於頁面頂部。它固定顯示所有已配置的出口。每個網卡依今日的日記錄分別計算上傳與下載。頂部同時保留今日合計。沒有今日記錄時，網卡顯示 `—` 與 `暂无记录`。只有實際採集到零流量時，網卡才顯示 `0 B`。

下方 `历史统计` 的出口與日期篩選，控制 `本月累计`、`所选日期范围` 與 `历史累计`。它也控制 `每日趋势`、`每日明细` 與 CSV 匯出。`今日流量` 區、`实时流量` 區與底部 `出口累计`，仍然顯示所有出口，方便隨時對照。

升級後，若保留的配置仍使用舊標籤 `4G`，頁面與新匯出的 CSV 都會顯示 `移动数据`。舊版 `4G` CSV 仍可匹配這個出口。其他自訂標籤保持原樣。

## 統計口徑

資料庫是 `/etc/traffic-history/vnstat.db`。這個檔案應位於持久化 overlay 分區，而不是 `/tmp`。預設配置只追蹤兩個出口。預設配置不統計 LAN 橋接與 TUN 網卡。外掛記錄整張網卡的收發位元組。這些位元組包含路由器自身的通訊與網路額外負擔。它們不等於電信帳單，也不等於只用瀏覽器的流量。

外掛依路由器當地時區的自然日分組。頁面時區預設為 `Asia/Shanghai`。vnStat 每 10 秒更新一次。它每分鐘保存一次。正常停止服務時也會保存。突然斷電可能損失最後約一分鐘尚未寫入的資料。日、月、年記錄預設不設保留期限。

頁面預設每 5 秒重新整理一次。每日歷史讀取已保存的資料庫，所以最多約延遲一分鐘。即時區直接讀取網卡計數，每次重新整理都會更新。即時速率是兩次讀取之間的平均值。第一次開啟頁面時，需要等待一次重新整理。

外掛從啟用監控時開始累計。它無法還原此前每天的流量。圖表最多顯示所選範圍最近 90 個有記錄的日期。表格與 CSV 保留該範圍內全部記錄。網卡缺少當天記錄時顯示 `—`。外掛不偽造歷史。

介面概覽的收發計數，通常涵蓋網卡本次啟動或重建以來的全部流量。本外掛的每日歷史只累計啟用後的增量。例如介面已有 154 GB 接收、491 GB 傳送，而外掛下午才啟用。此時歷史顯示的數十 GB，只是下午啟用後記錄的上傳與下載。這不是資料遺失。首次當天不滿一天。即時區的網卡累計量可以與介面概覽對照。不過它會隨網卡重建或重啟歸零。

## 持久化與備份

資料庫是未列入套件清單的執行資料。外掛解除安裝時，不會主動刪除歷史。系統升級或重刷之前，請單獨備份 `/etc/traffic-history/` 與 `/etc/config/traffic_history`。請不要在 daemon 執行時直接複製 SQLite 資料庫。先停止 `traffic_history` 服務。再複製整個目錄。最後重新啟動服務。

## CSV 匯入疊加

點選右上角的 `导入 CSV`。請選擇檔案。請檢查日期與記錄數。再檢查上傳與下載總量，以及重疊的數量。檢查完成後，再點選 `导入并叠加`。

- 請使用本外掛匯出的 CSV。位元組數必須是非負整數。外掛支援只有 WAN 與 `移动数据` 標籤的舊版 CSV，也相容舊 `4G` 標籤。新版表頭包含實際網卡名。修改標籤後仍可匹配。舊版依標籤匹配。標籤必須唯一。檔案中的網卡必須已配置。
- 外掛依「日期與實際網卡名」逐項相加。例如原記錄下載 100、上傳 20 位元組。匯入同一天同網卡下載 50、上傳 5 位元組。結果是下載 150、上傳 25 位元組。新日期直接加入。空白網卡日期保持缺失。合計欄只用於檢查。
- 匯入用於補加獨立流量。把目前已有的歷史再匯入一次，也會增加相同流量。整組記錄內容相同時，外掛會拒絕再次匯入。修改檔名、行順序或標籤都無法繞過比對。拆分檔案或修改記錄內容後，請自行確認沒有重複。
- 日期保留 CSV 中的自然日。外掛不做時區換算。單次最大 8 MiB、100000 條網卡日記錄。上傳會自動分塊。整個檔案檢查完成後，才一次提交。
- 匯入資料與去重標記持久保存在 `/etc/traffic-history/imports.tsv`。上次成功匯入前的資料保存在 `imports.tsv.bak`。備份整個 `/etc/traffic-history/` 目錄，即可同時保留 vnStat 原始記錄與匯入記錄。

圖表、表格、今日、本月、範圍合計、各網卡累計與後續 CSV 匯出，都包含匯入的資料。即時網卡計數與採集程序繼續獨立運作。匯出檔只包含目前選擇的日期範圍與網卡。要匯出全部每日記錄，請先選擇 `全部记录` 與 `全部出口`。

## 頁面配置

點選頁面右上角的 `设置`，可以保存下列選項。對話框標題是 `流量统计设置`。配置會寫入 `/etc/config/traffic_history`。重新開啟頁面與路由器重啟後，配置都會保留。

| 選項 | 預設值 | 作用 |
| --- | --- | --- |
| `流量单位` | 十進位 GB | 使用 1000 進位的 kB、MB、GB，或 1024 進位的 KiB、MiB、GiB。 |
| `页面刷新间隔` | 5 秒 | 可選 5、10、15、30、60、120、300 秒。它控制網頁讀取頻率。 |
| `默认日期范围` | 最近 30 天 | 再次開啟頁面時使用。可選 7、30、90 天或全部。 |
| `实时流量` | 顯示 | 顯示網卡本次啟動的計數與取樣平均速率。 |
| `页面时区` | Asia/Shanghai | 控制頁面的日期範圍與時間顯示。它應與系統時區一致。 |

修改完成後，點選 `保存设置`。要放棄修改，點選 `取消`。

`GB = 1000³` 位元組，`GiB = 1024³` 位元組，因此 `1 GiB ≈ 1.074 GB`。切換單位只影響顯示。切換單位不改資料庫。CSV 始終使用原始位元組。頁面重新整理間隔不改變背景統計或寫入頻率。它也不會重啟網路服務。

## 啟動錯誤排查

舊版呼叫 `procd_open_instance` 時沒有傳入實例名。遇到會直接執行 `shift` 的 procd 版本時，它會回報 `shift count out of range`。1.2.0 版改用明確的 `main` 實例。重新載入時也指定同一個實例。

`ubus call service delete ... (Not found)` 表示準備刪除的服務當時未註冊。首次安裝時無條件執行 `restart` 會觸發它。1.2.0 版在服務執行時才執行 `restart`。首次安裝執行 `start`。這條錯誤本身不代表流量資料庫已刪除。

## 配置其他網卡

編輯 `/etc/config/traffic_history` 的 `interface` 段。內容如下。

```uci
config interface 'wan'
    option device 'eth0'
    option label 'WAN'

config interface 'cellular'
    option device 'wwand0'
    option label '移动数据'
```

`device` 必須是實際網卡名，不是 LuCI 的邏輯介面名。請保存配置檔案。請執行 `/etc/init.d/traffic_history restart`。相同裝置在頁面只計一次。新增裝置從加入時開始記錄。舊裝置的歷史仍在資料庫中。重新加入配置即可查看。請不要同時相加同一路流量的實體網卡與橋接介面。TUN 介面也一樣。

若路由器不在中國時區，請同時檢查系統時區。請把 `main.timezone` 修改為對應的 IANA 時區名。這個選項只控制頁面日期範圍。背景服務依系統當地時區分組。

## 本地建置與檢查

建置需要 Python 3 與 Node.js。背景回歸檢查另需 POSIX shell 與 awk。Windows 可以使用 Git Bash 或 WSL。不需要交叉編譯器。

```sh
node tests/core.cjs
node tests/view.cjs
sh tests/backend.sh
python scripts/build_ipk.py
python tests/package.py
```

輸出位於 `release/`，同時產生 SHA256。建置腳本只打包本專案的 `root/` 與 `htdocs/`。它統一 Unix 權限與換行。它不包含路由器密碼、資料庫或訂閱資訊。固定版本的建置支援 `SOURCE_DATE_EPOCH`。預設產生可重複的封存檔。

文件用受控中文 linter 檢查。它只查機械規則，不挑情態。

```sh
python scripts/ste-lint-zh.py README.zh-TW.md
python scripts/ste-lint-zh.py --instructions README.zh-TW.md
python scripts/ste-lint-zh.py --selftest
```

`--instructions` 另查指令句長度。`--selftest` 驗證簡繁規則、代碼跳過與情態保護。

要在電腦上預覽介面時，請執行下列命令。

```sh
node scripts/preview_ui.cjs
# 瀏覽器開啟 http://127.0.0.1:8765/
# 深色範例使用 /?theme=dark，缺少記錄的範例使用 /?case=missing
```

預覽服務啟動後，可執行瀏覽器回歸檢查。

```sh
npm install --no-save --prefix artifacts/ui-tools playwright
node tests/ui.cjs
```

此檢查需要 Playwright 與 Chrome。截圖保存於 `artifacts/ui/`。可用 `PLAYWRIGHT_MODULE` 與 `CHROME_PATH` 指定路徑。

本地預覽使用真實頁面程式碼與範例資料。它不連線路由器。可選的 LuCI Bootstrap 基礎樣式放在 `artifacts/ui/luci-bootstrap.css`。未提供樣式時，預覽使用瀏覽器基礎樣式。預覽腳本與範例資料不會打入 IPK。

也可以把本目錄放入 OpenWrt SDK 的 `package/luci-app-traffic-history`，再執行下列命令。

```sh
make package/luci-app-traffic-history/compile V=s
```

有快照時，可以執行 `node tests/router.cjs artifacts`。它檢查正常停止時的保存、服務重啟後的保留與後續成長。快照只存放在 `artifacts/`，Git 會忽略它。本文件不宣稱新版路由器已實測。

## 目錄

```text
htdocs/luci-static/resources/   LuCI 頁面、統計模型與樣式
root/etc/config/                統計出口配置
root/etc/init.d/                procd 背景服務
root/etc/traffic-history/       vnStat 獨立配置（執行時資料庫也在此）
root/usr/libexec/               JSON 讀取、CSV 匯入後端與安裝初始化
root/usr/share/traffic-history/ 匯入檢查、疊加與 JSON 序列化
root/usr/share/luci/menu.d/     狀態選單入口
root/usr/share/rpcd/acl.d/      歷史讀取與獨立的匯入寫入權限
scripts/                        IPK 打包與本地介面預覽
tests/                          資料口徑與封包結構檢查
```

建議把原始碼提交到 GitHub。IPK 與檢查檔請上傳到 Release。`release/`、資料庫與測試快照預設不進入 Git。

專案已提供 GitHub Actions 工作流程。上傳原始碼後，它會自動檢查並打包。你可以在對應執行的 Artifacts 中下載 IPK 與 SHA256 檔案。它不會連線你的路由器。

MIT License。
