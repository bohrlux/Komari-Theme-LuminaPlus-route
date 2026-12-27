# Changelog

本仓库基于 `shanyang242/Komari-Theme-LuminaPlus` `v1.3.8`（commit `4bd2b74`）维护定制分支。

## v1.3.8-route.5 (2026-12-27)

### Changed
- 流量重置日显示逻辑调整为 **`主题自定义 > 后端节点重置配置 > 账单到期日`**（不再在未配置主题覆盖时直接忽略后端 `traffic_reset_day`）。
- 优先使用有效且不早于当日（浏览器本地日历日）的 `traffic_reset_at`；缺失或已过期时按 `traffic_reset_day` 月度滚动并收敛月末日期。
- `NodeInfoSchema` 与 `AdminClientSchema` 增加可选字段：`traffic_reset_day`、`traffic_reset_time`、`traffic_reset_timezone`、`traffic_reset_at`。
- 悬浮提示补充后端时间与时区信息，主题管理面板中的重置日文案与来源标签更新为 `自定义` / `节点配置` / `账单日`。
- `scripts/make-preview.mjs` 支持在无 `docs/images/theme-preview.png` 时直接复用根目录 `preview.png`。
- 整理独立仓库文档（`README.md`、`CHANGELOG.md`、`extras/README.md`、`.github/release-notes/v1.3.8-route.5.md`）。

## v1.3.8-route.4 (2026-12-26)

### Added
- 接入 `public:getPublicReturnRoutes`（及兼容接口 `/api/task/return-route`），在节点卡片与汇总栏显示三网回程线路徽章及异常置信提示。
- 支持读取可选同源去程快照 `/forward-routes.json`，自动合并去/回程线路（同线单标、异线 `A->B` 虚线样式）。
- 新增双栈节点单卡 `V4 / V6` 切换，按需拉取 IPv6 三网 Ping 与路由信息。
- 收录配套脱敏去程探测脚本 `extras/lite-forward-route-probe.py`。

### Fixed
- 修复移动端 WebKit 下 `content-visibility: auto` 引起的路由胶囊串色与裁剪问题，调整 `V4 / V6` 切换按钮对齐。

### Changed
- `komari-theme.json` 保留 `short: "LuminaPlus"` 并置空 `url`，避免被主题市场自动更新覆盖。
