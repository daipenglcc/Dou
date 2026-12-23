# 数据库使用与运维指南（SQLite）

本项目使用 **Node.js 22 原生内置 `node:sqlite`**（零第三方 C++ 驱动编译依赖），数据存储在本地单文件 SQLite 数据库中，由 [src/utils/db.js](src/utils/db.js) 统一管理。

- **默认文件路径**：`data/dou.sqlite`（容器内为 `/app/data/dou.sqlite`）
- **自定义路径**：可通过环境变量 `SQLITE_PATH` 覆盖
- **连接模式**：开启 `WAL`（Write-Ahead Logging）模式 + `synchronous = NORMAL` + `busy_timeout = 5000ms`

---

## 一、数据表说明（共 2 张表）

### 1. `parse_records` — 解析历史记录表

记录 Web 端与微信小程序用户的每次解析历史，用于「解析记录」列表分页展示。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `INTEGER` | 自增主键 |
| `openid` | `TEXT` | 用户标识（微信 `openid` 或 Web 端本地生成的 `web_xxx`） |
| `platform` | `TEXT` | 平台标识：`douyin` / `xiaohongshu` / `kuaishou` / `bilibili` / `toutiao` |
| `media_type` | `TEXT` | 内容类型：`video` / `image` |
| `url` | `TEXT` | 用户输入的分享文本或链接 |
| `title` | `TEXT` | 解析出的作品标题或描述 |
| `created_at` | `TEXT` | 北京时间字符串（`YYYY-MM-DD HH:MM:SS`），查询接口统一拼接为 `+08:00` ISO-8601 |

- **索引**：`idx_parse_records_created_id (created_at DESC, id DESC)`，支持高效分页查询。
- **写入方式**：`POST /api/parse` 采用**后台异步落库**，不阻塞用户解析响应。

### 2. `proxy_fallback_domains` — 代理降级域名与 24h 邮件冷却表

用来**自动收集“需要补进微信小程序白名单的新 CDN 域名”，并防止重复发告警邮件轰炸**：

1. **自动发现漏配域名**：当某平台启用新 CDN 子域名且尚未加入 `DIRECT_DOMAINS` 或小程序 `downloadFile` 合法域名时，客户端直连失败会自动降级走 Cloudflare 代理，同时上报写入该表。
2. **24 小时邮件冷却去重**：通过 `last_notified_at` 控制，同一个域名 24 小时内最多只发 1 封提醒邮件（累计触发次数记入 `hit_count`）。
3. **每日自检汇总**：每天 15:00 的自检任务会查询该表最近 7 天触发过的未配置域名，汇总到自检邮件中方便一键复制配置。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `INTEGER` | 自增主键 |
| `host` | `TEXT UNIQUE` | 触发降级的 CDN 子域名（唯一键） |
| `platform` | `TEXT` | 所属平台 |
| `media_type` | `TEXT` | 媒体类型（`video` / `image` / `unknown`） |
| `source` | `TEXT` | 上报来源（`miniprogram` / `web` / `worker-proxy` 等） |
| `reason` | `TEXT` | 降级原因 |
| `sample_url` | `TEXT` | 样本资源 URL |
| `hit_count` | `INTEGER` | 累计触发降级次数 |
| `last_notified_at` | `TEXT` | 上次发送邮件告警的时间（ISO-8601 UTC） |
| `created_at` | `TEXT` | 首次发现时间 |
| `updated_at` | `TEXT` | 最近一次触发时间 |

---

## 二、什么是 SQLite 的 WAL 模式？

**WAL（Write-Ahead Logging，预写日志模式）**是 SQLite 官方推荐给 Web 服务的高性能模式：

- **默认模式**：写入时会直接修改并锁住主文件 `dou.sqlite`，期间读请求会被阻塞，容易报 `database is locked`。
- **WAL 模式**：写入时不直接改主文件，而是顺序追加写到旁边的 `dou.sqlite-wal` 文件里，**读写完全互不阻塞**，写入速度也快得多。

运行期间 `data/` 目录下可能会同时出现 3 个文件：
- `dou.sqlite`：主数据库文件
- `dou.sqlite-wal`：暂存尚未合并进主文件的最新写入数据
- `dou.sqlite-shm`：协助读操作快速检索 `-wal` 数据的共享内存索引文件

> 当 `-wal` 积累到一定大小（约 4MB）或服务优雅退出（`SIGTERM`/`SIGINT` 执行 `PRAGMA wal_checkpoint(TRUNCATE)`）时，SQLite 会自动将 `-wal` 合并回 `dou.sqlite`。

---

## 三、Docker 持久化挂载（避坑重点）

**必须挂载整个 `data/` 目录，严禁只挂载单个 `dou.sqlite` 文件**：

```bash
-v /www/wwwroot/Dou/data:/app/data
```

- **原因**：WAL 模式会在数据库同目录下动态创建和读写 `dou.sqlite-wal`、`dou.sqlite-shm`；挂载整个目录才能确保主文件和 WAL 日志全部持久化在宿主机硬盘上。
- 挂载后，日常 `git pull`、`docker build`、`docker rm -f dou-api` 重建容器均**不会丢失任何数据**。

---

## 四、首次迁移与日常备份/拉取

### 1. 数据边界原则

- **线上服务器 `/www/wwwroot/Dou/data/dou.sqlite` 为唯一真实主库**。
- 本地开发机的 `data/dou.sqlite` 仅作开发测试或离线分析使用，**不做本地 ↔ 服务器双向同步**，避免覆盖冲突。
- `data/` 已加入 `.gitignore` 和 `.dockerignore`，不会被 `git push` 或 `docker build` 打包泄漏。

### 2. 首次上线上传数据（本地 → 服务器，只传一次）

在服务器创建数据目录，将本地已同步好的 `data/dou.sqlite` 上传到 `/www/wwwroot/Dou/data/dou.sqlite`：

```bash
# 服务器上先建目录
mkdir -p /www/wwwroot/Dou/data

# 本地上传（或直接通过宝塔文件管理上传）
scp ./data/dou.sqlite root@你的服务器IP:/www/wwwroot/Dou/data/dou.sqlite
```

### 3. 自动邮件备份（每日凌晨 03:00）

生产环境已内置 `node-cron` 定时任务（[src/utils/dbBackup.js](src/utils/dbBackup.js)）：
- **默认执行时间**：每天北京时间 **03:00**（`0 3 * * *`，可通过环境变量 `DB_BACKUP_CRON` 自定义）。
- **备份机制**：自动执行 `VACUUM INTO` 生成合并 WAL 后的强一致单文件快照，经 gzip 压缩为 `dou-backup-YYYY-MM-DD.sqlite.gz`，通过 QQ SMTP 发送到 `REPORT_EMAIL` 邮箱，发完自动清理临时文件。
- **恢复方式**：解压 `gunzip dou-backup-YYYY-MM-DD.sqlite.gz`，将解压后的文件改名为 `dou.sqlite` 放回 `data/` 目录即可直接使用（不需要额外的 `-wal` 或 `-shm` 文件）；恢复到线上服务器时，先 `docker stop dou-api` 并清理旧的 `-wal` / `-shm`，覆盖 `/www/wwwroot/Dou/data/dou.sqlite` 后再 `docker start dou-api`。

### 4. 日常把线上数据拉回本地备份/查看（服务器 → 本地）

**方式 A（推荐，不停服热快照，100% 强一致）**：

```bash
# 1. 在容器内生成单文件一致快照（自动合并 WAL，不影响线上读写）
ssh root@你的服务器IP "docker exec dou-api node -e \"const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('/app/data/dou.sqlite'); db.exec(\\\"VACUUM INTO '/app/data/backup.sqlite'\\\"); db.close();\""

# 2. 拉回本地并清理本地旧 WAL 临时文件
rm -f data/dou.sqlite-wal data/dou.sqlite-shm
scp root@你的服务器IP:/www/wwwroot/Dou/data/backup.sqlite ./data/dou.sqlite
```

**方式 B（宝塔面板手动下载）**：
- 若不停服：请将 `/www/wwwroot/Dou/data/` 下的 **`dou.sqlite`、`dou.sqlite-wal`、`dou.sqlite-shm`** 一起下载到本地 `data/`（若没有 `-wal`/`-shm` 则只下 `dou.sqlite`）。
- 若只下单个 `dou.sqlite`：可先执行 `docker stop dou-api`（自动合并 WAL），下载完成后再 `docker start dou-api`。
