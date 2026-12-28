# Linux 服务器 Docker 部署指南

## 架构总览

```text
用户 / 小程序
  ├── https://douyin.vues.cn   → 腾讯云 EdgeOne Pages 边缘函数（免备案 + 自动 HTTPS）
  │                              → 透传至自有京东云服务器 http://117.72.203.36:7777（Docker）
  │                                （全部解析逻辑 + 5分钟内存缓存 + 本地 SQLite + 每日定时自检/备份）
  └── https://download.vues.cn → Cloudflare Worker（大文件流式代理 + 出口 IP 风控中继，不耗服务器带宽）
```

---

## 一、首次部署

### 1. 上传代码与历史数据到服务器 `/www/wwwroot/Dou`

**方式 A（宝塔面板直接上传，推荐）**：上传以下 7 项到 `/www/wwwroot/Dou`（**不要上传** `node_modules/`、`.git/`、`.env*`）：
- 文件夹：`src`、`public`、`data`（内含 `dou.sqlite`）
- 文件：`Dockerfile`、`.dockerignore`、`package.json`、`package-lock.json`

**方式 B（Git 拉取）**：
```bash
cd /www/wwwroot/
git clone https://github.com/daipenglcc/Dou.git
cd Dou
mkdir -p /www/wwwroot/Dou/data
# 首次迁移需把本地 data/dou.sqlite 上传到 /www/wwwroot/Dou/data/dou.sqlite
```

### 2. 放行端口并构建启动 Docker 容器

先在 **京东云安全组** + **宝塔「安全」防火墙** 放行入站 TCP 端口 **`7777`**，再在 `/www/wwwroot/Dou` 目录打开终端执行：

```bash
# 1. 进入项目目录
cd /www/wwwroot/Dou

# 2. 构建镜像
docker build -t dou-api .

# 3. 清理旧容器（如有）
docker rm -f dou-api 2>/dev/null || true

# 4. 启动容器（后台常驻 + 重启自启 + 256MB 内存上限 + 持久化挂载 SQLite 目录）
docker run -d \
  --name dou-api \
  --restart unless-stopped \
  --memory="256m" \
  -p 7777:7777 \
  -v /www/wwwroot/Dou/data:/app/data \
  dou-api

# 5. 查看启动日志（按 Ctrl+C 退出日志视图，容器继续在后台运行）
docker logs -f dou-api
```

启动成功预期日志（按 `Ctrl+C` 退出日志，容器在后台运行）：

```text
SQLite database initialized: /app/data/dou.sqlite
Server is running on port 7777
每日解析自检定时任务已启动：[0 15 * * *]（Asia/Shanghai）
每日数据库邮件备份任务已启动：[0 3 * * *]（Asia/Shanghai）
```

### 3. 配置 EdgeOne Pages 入口与 Cloudflare DNS（仅首次配置）

1. **EdgeOne Pages 边缘转发函数**：
   - 将项目里的 `edge-functions/[[default]].js` 打包为 `edgeone-proxy.zip`（`zip -r edgeone-proxy.zip edge-functions/`），在腾讯云 EdgeOne Pages `dou` 项目中选择「生产环境」直接上传部署；
   - 它会自动为 `https://douyin.vues.cn` 提供免费 HTTPS，并将全部请求透传到 `http://117.72.203.36:7777`。
2. **Cloudflare DNS**：
   - **`douyin.vues.cn`**：`CNAME -> douyin.vues.cn.pages.dnsoe6.com`，保持 **灰云（仅 DNS）**；
   - **`download.vues.cn`**：`Worker -> dou-download-proxy`，保持 **橙云（已代理）**。
3. **Cloudflare Worker**：若修改过 `cf-worker/worker.js`，在本地执行一次 `npx wrangler deploy`。

---

## 二、上线验收

```bash
# 1. 验证 SQLite 历史数据挂载正常
curl "http://127.0.0.1:7777/api/records?page=1&pageSize=3"

# 2. 验证外网 7777 与 EdgeOne HTTPS 入口
curl -I "https://douyin.vues.cn/"

# 3. 验证解析接口
curl -X POST "https://douyin.vues.cn/api/parse" \
  -H "Content-Type: application/json" \
  -d '{"shareText":"https://v.douyin.com/ab9ZPlJQMuo/","direct":1}'

# 4. 手动触发一次全平台自检（加 ?notify=1 会同步发邮件）
curl "http://127.0.0.1:7777/api/health-check"
```

---

## 三、日常更新部署

日常修改解析器、前端或配置时，**无需改动 EdgeOne Pages 和 Cloudflare Worker**，只需更新服务器代码（宝塔覆盖 `src/` 等文件或 `git pull`）并重建容器：

```bash
# 1. 进入项目目录
cd /www/wwwroot/Dou

# 2. 记录当前旧镜像 ID（用于更新完成后精准清理，不影响其他项目镜像）
OLD_IMG=$(docker images -q dou-api:latest)

# 3. 构建新镜像
docker build -t dou-api .

# 4. 删除旧容器
docker rm -f dou-api 2>/dev/null || true

# 5. 启动新容器
docker run -d \
  --name dou-api \
  --restart unless-stopped \
  --memory="256m" \
  -p 7777:7777 \
  -v /www/wwwroot/Dou/data:/app/data \
  dou-api

# 6. 精准删除本项目刚刚替换下来的旧镜像
[ -n "$OLD_IMG" ] && [ "$OLD_IMG" != "$(docker images -q dou-api:latest)" ] && docker rmi "$OLD_IMG" || true

# 7. 查看启动日志（按 Ctrl+C 退出）
docker logs -f dou-api
```

> 数据挂载在宿主机 `/www/wwwroot/Dou/data`，重建容器不会丢失历史数据。数据库运维与备份恢复见 [DATABASE.md](DATABASE.md)。

---

## 四、内置定时任务（北京时间）

- **每日 `03:00`**：SQLite 热快照压缩备份并发送到邮箱（`DB_BACKUP_CRON` 可自定义）。
- **每日 `15:00`**：全平台解析与直连自检并发送邮件报告（`HEALTH_CHECK_CRON` 可自定义）。
- 如需临时关闭全部定时任务，启动容器时加 `-e ENABLE_SCHEDULER=false`。

---

## 五、解析记录特权与开关配置（后端统一控制，免小程序发版）

特权微信 OpenID 与各项展示开关集中维护在 `src/utils/recordsPolicy.js` 的 `RECORDS_POLICY` 中（同时支持通过环境变量覆盖）：

- `adminOpenids` / `ADMIN_OPENIDS`：特权微信 OpenID 列表
- `scopeMode` / `RECORDS_SCOPE_MODE`：`self`（默认：普通用户仅看自己，特权看全量）/ `all`（全员看全量）
- `showSourceTag` / `RECORDS_SHOW_SOURCE_TAG`：`admin`（默认：仅特权可见小程序/网页端标签）/ `all` / `off`
- `showMineTag` / `RECORDS_SHOW_MINE_TAG`：`true`（默认：特权全量列表中标记自己解析的内容）/ `false`
- `mineTagText` / `RECORDS_MINE_TAG_TEXT`：本人标识文字（默认 `我的`）
