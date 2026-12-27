# Komari-Theme-LuminaPlus-route

基于 [shanyang242/Komari-Theme-LuminaPlus](https://github.com/shanyang242/Komari-Theme-LuminaPlus) `v1.3.8`（commit `4bd2b74`）的个人定制增强分支，主要面向 [Lite-Plus](https://github.com/nuomiiiii/Lite-Plus) 增加去/回程三网路由合并展示、双栈节点 `V4 / V6` 切换、自动读取后端流量重置日以及移动端 WebKit 样式修复。

<p align="center">
  <img src="preview.png" alt="Komari-Theme-LuminaPlus-route 预览" width="85%">
</p>

## 相对上游的主要改动（`v1.3.8-route.5`）

- **自动读取后端流量重置日（`v1.3.8-route.5`）**
  - 流量重置日优先级调整为：**主题自定义（`trafficResetDays`） > 后端节点配置（`traffic_reset_day` / `traffic_reset_at`） > 账单到期日**。
  - 当后端返回 `traffic_reset_at` 且处于当日或未来时，按浏览器本地日历日直接计算倒计时；当 `traffic_reset_at` 缺失或已过期时，按 `traffic_reset_day` 月度滚动并收敛月末日期。
  - 悬浮提示与主题管理面板同步展示来源标签（`自定义` / `节点配置` / `账单日`）及时间、时区信息。
- **三网回程 + 去程合并展示（`v1.3.8-route.4`）**
  - 接入 Lite-Plus `public:getPublicReturnRoutes`（及兼容接口 `/api/task/return-route`），在节点卡片与汇总栏展示线路徽章。
  - 支持可选的同源去程快照 `/forward-routes.json`（见 [`extras/`](extras/)），自动合并去程与回程线路：等价线路单标展示（如 `CN2 GIA`、`CUG VIP`），去/回程不一致时以虚线 `A->B` 样式标出（如 `163->4837`）。
  - 识别 `suspected_blocked` 与 `high_confidence` 提示。
- **双栈节点单卡 `V4 / V6` 切换**
  - 自动发现节点绑定的 IPv6 三网 Ping / 回程任务，在单张节点卡片内切换 `V4 / V6` 查看对应延迟、丢包与路由，避免拆成重复卡片。
- **移动端 WebKit 渲染修复**
  - 修复移动端 Safari/WebKit 下 `content-visibility: auto` 引起的路由胶囊裁剪/串色问题，优化 `V4 / V6` 切换按钮对齐。
- **防止自动更新覆盖**
  - `komari-theme.json` 保留 `short: "LuminaPlus"`，并将 `url` 置空，避免被主题市场自动更新覆盖定制改动。

完整变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 目录说明

- `src/`：主题前端源码（React 19 + TypeScript + Vite + Tailwind CSS v4）
- `public/`：静态资源（内置国旗 SVG、测试视频与清单文件）
- `scripts/`：预览图与 ZIP 打包脚本
- `extras/lite-forward-route-probe.py`：可选配套脚本，通过 Globalping 公共 API 生成脱敏的去程快照 `/forward-routes.json`，详见 [extras/README.md](extras/README.md)

## 本地开发与构建

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

生成可直接上传到 Lite-Plus / Komari 后台的主题 ZIP 包（输出 `Komari-Theme-LuminaPlus-v<version>.zip`）：

```bash
npm run package
```

本地无后端 UI 审查（仅开发环境生效，生产构建不包含测试数据）：

```bash
npm run dev -- --host 0.0.0.0
# 打开页面后追加 ?mock=1
```

## 部署到 Lite-Plus / Komari

1. 从 Release 下载 `Komari-Theme-LuminaPlus-v1.3.8-route.5.zip`，或使用本地 `npm run package` 生成的压缩包。
2. 覆盖部署到主题目录（例如 `/opt/lite/data/theme/LuminaPlus/`）时：
   - 替换 `dist/`、`komari-theme.json`、`preview.png`；
   - 保留 `.lite/` 目录与原有目录权限；
   - 若启用了去程探测，部署后重新将 `forward-routes.json` 拷贝回 `dist/forward-routes.json`。
3. 静态资源替换无需重启主控服务，刷新浏览器页面即可生效（必要时 `Ctrl+F5` 强制刷新）。

## GitHub Actions 自动化发布

仓库保留了 [`.github/workflows/build-package.yml`](.github/workflows/build-package.yml)：

- 支持手动触发 `workflow_dispatch` 构建产物；
- 推送 `v*` 标签时，自动运行 Lint、测试、打包，并读取 `.github/release-notes/<tag>.md` 发布 GitHub Release（已预置 `.github/release-notes/v1.3.8-route.5.md`）。

> 本分支中 `scripts/make-preview.mjs` 已增加回退逻辑：若仓库不包含 `docs/images/theme-preview.png`，会自动沿用根目录下的 `preview.png`，确保 CI 打包正常通过。

## 致谢与协议

本项目遵循 **MIT License**（见 [LICENSE](LICENSE)），保留上游版权声明。

- 上游主题：[shanyang242/Komari-Theme-LuminaPlus](https://github.com/shanyang242/Komari-Theme-LuminaPlus)（`v1.3.8`，MIT）
- 原始设计：[stqfdyr/komari-theme-Lumina](https://github.com/stqfdyr/komari-theme-Lumina)
- 视频背景参考：[Montia37/komari-theme-purcarte](https://github.com/Montia37/komari-theme-purcarte)
- 服务端与路由口径参考：[nuomiiiii/Lite-Plus](https://github.com/nuomiiiii/Lite-Plus)
