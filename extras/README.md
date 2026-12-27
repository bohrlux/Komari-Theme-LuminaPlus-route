# 可选配套脚本：去程路由探测（`lite-forward-route-probe.py`）

用于配合 `Lite-Plus` 生成同源静态快照 `forward-routes.json`，供主题合并展示「去程 → 回程」路由。

## 特性与脱敏说明

- 以**只读模式**读取 `Lite-Plus` SQLite 数据库（默认 `/opt/lite/data/lite.db`）中已启用的 `return_route_tasks`。
- 复用 `Lite-Plus` 自动更新的 BGP 前缀库（默认 `/opt/lite/data/return-route-bgp-prefixes.json`），保持去/回程分类口径一致。
- 调用 Globalping 公共 API（无需私钥或账号 Token）执行中国大陆三网（电信 / 联通 / 移动）至海外节点的去程探测，并对 24 小时内的历史有效结果做防抖保留。
- **严格脱敏输出**：JSON 仅包含节点 UUID、`ping_task_id`、运营商、IP 版本、线路标签、探测城市与时间戳，**不落盘任何目标 IP 或 traceroute 跳点**。
- 仅使用 Python 3 标准库，无第三方依赖。

## 命令行参数

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `--db` | `/opt/lite/data/lite.db` | Lite-Plus 数据库路径（只读打开） |
| `--bgp-prefixes` | `/opt/lite/data/return-route-bgp-prefixes.json` | BGP 前缀数据库路径 |
| `--overrides` | `/opt/lite/data/forward-route-overrides.json` | 可选手动覆盖文件 |
| `--state` | `/var/lib/lite-forward-route/forward-routes.json` | 持久化状态快照路径 |
| `--publish` | `/opt/lite/data/theme/LuminaPlus/dist/forward-routes.json` | 发布到主题静态目录的路径（父目录存在时写入） |
| `--dry-run` | 关闭 | 仅打印输出 JSON 到标准输出，不写文件 |

## 可选手动覆盖格式（`forward-route-overrides.json`）

```json
{
  "nodes": {
    "<node-uuid-or-name>": {
      "v4": { "telecom": "CN2 GIA", "unicom": "CUG VIP", "mobile": "CMIN2" },
      "v6": { "telecom": "163" }
    }
  }
}
```

## `systemd` 定时运行示例

`/etc/systemd/system/lite-forward-route.service`：

```ini
[Unit]
Description=Lite-Plus Forward Route Probe
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 /usr/local/sbin/lite-forward-route-probe.py
```

`/etc/systemd/system/lite-forward-route.timer`：

```ini
[Unit]
Description=Run Lite-Plus Forward Route Probe every 2 hours

[Timer]
OnBootSec=2min
OnUnitActiveSec=2h
Persistent=true

[Install]
WantedBy=timers.target
```

启用命令：

```bash
install -m 0755 extras/lite-forward-route-probe.py /usr/local/sbin/lite-forward-route-probe.py
mkdir -p /var/lib/lite-forward-route
systemctl daemon-reload
systemctl enable --now lite-forward-route.timer
systemctl start lite-forward-route.service
```

> 升级或重新部署主题后，请重新拷贝一次状态文件至主题 `dist/` 目录：
> `cp -p /var/lib/lite-forward-route/forward-routes.json /opt/lite/data/theme/LuminaPlus/dist/forward-routes.json`
