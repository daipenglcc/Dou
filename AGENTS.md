# AGENTS.md

本项目唯一的 AI 协作与架构规范真相来源（`CLAUDE.md` / `GEMINI.md` 均以本文件为准）。

## 项目概述

基于 Koa2 的多平台视频/图集无水印解析与下载服务，支持抖音、小红书、快手、B站、今日头条。本地默认运行端口 `7777`。

## 生产架构（单源站 + 极简边缘代理网关）

- **主站业务源站（`https://douyin.vues.cn`）**：以 Docker 部署在自有国内 Linux 服务器（监听 `7777` 端口，宝塔 Nginx 反向代理，见 `Dockerfile` 与 `DEPLOY.md`），`src/` 为**唯一业务逻辑与配置真相来源**（所有平台解析器、5 分钟内存缓存与异步落库、示例 `examples.js`、直连白名单与大小限制 `directDomains.js`、小程序远程配置 `mpConfig.js`、基于 `node-cron` 的每日自检与降级邮件告警 `healthCheck.js`）。
- **极简边缘代理网关（`https://download.vues.cn`）**：由 `cf-worker/worker.js` 承载（`wrangler.jsonc` 配置 `placement.region: "aws:ap-east-1"`），仅负责：
  1. 高速流式下载代理（`/api/proxyFile`、`/api/download-stream`，不消耗自有服务器带宽）；
  2. 为主站解析器提供受限白名单的边缘抓取中继（`/api/edge-fetch`，不含任何平台解析逻辑），在自有服务器 IP 遇风控/超时时切换 Cloudflare 出口 IP 池兜底；
  3. 其余 `/api/*` 直接透明透传回源主站（兼容既有客户端）。

## 常用命令

```bash
npm run dev     # 开发模式（nodemon 热重载）
npm start       # 生产模式启动
npm run lint    # ESLint 检查并自动修复
```

无自动化测试套件，变更后需跑 `npm run lint` 并结合脚本或线上/本地接口验证。

## 代码风格

- **模块系统**：CommonJS（`require` / `module.exports`），纯 JavaScript（不使用 TypeScript）
- **格式化**：单引号、无分号、Tab 缩进（宽度 4）、行宽 100、无尾逗号
- Pre-commit hook（Husky + lint-staged）自动执行 ESLint 和 Prettier 修复

## 项目结构

```
src/app.js                         ← Koa 入口与静态资源
src/routes/video.js                ← 所有 API 路由（解析/代理/配置/记录/微信登录/自检）
src/utils/platformProcessor.js     ← 调度层：域名识别 → 策略分发
src/utils/platforms/*Parser.js     ← 各平台解析器，统一输出结构
src/utils/directDomains.js         ← 直连精确子域名白名单、大小限制配置与 direct_flags 计算
src/utils/mpConfig.js              ← 微信小程序远程统一配置（文案/平台/公告/分享/超时/并发）
src/utils/examples.js              ← 各平台示例分享链接（接口与每日自检共用）
src/utils/healthCheck.js           ← 每日解析与直连自检、降级代理域名 24h 冷却邮件提醒
src/utils/mailer.js                ← QQ SMTP 发信实例
src/utils/db.js                    ← 本地 SQLite（Node 22 内置 node:sqlite，WAL 模式）
src/utils/userAgents.js            ← UA 池，getRandomUA()
src/utils/edgeFetch.js             ← 受限白名单边缘抓取中继客户端（双 IP 池兜底）
src/views/index/index.ejs          ← Web 端单页应用（Vue 3 CDN，直连优先 + 降级代理）
cf-worker/worker.js                ← 极简流式代理 + 边缘抓取中继 + 透明回源网关
```

## 统一解析输出格式

所有解析器的 `parseUrl(shareUrl)` 返回：

```js
{
  project:   { project_id, title, desc, type: 'video'|'image', cover, url_list, size_list },
  author:    { author_id, nickname, avatar },
  statistics: { digg_count, comment_count, share_count, collect_count },
  platform:  'douyin' | 'xiaohongshu' | 'kuaishou' | 'bilibili' | 'toutiao'
}
```

`/api/parse` 会自动补齐 `platform_name`、`platform_icon`、`project.direct_flags`、`project.preview_use_proxy`、`project.download_limit_msg` 以及顶层 `config`。

## 解析器多级兜底规范（强制）

1. **逐级降级，全败才报错**：每个平台的每种内容类型（视频 / 图文）均采用「主方案 → 备用方案 1 → 备用方案 2 → …」的多级策略链；前序方案遇到风控、超时、空数据或结构变更时自动切入下一级方案，**只有全部方案均失败**（或明确识别作品已删除/下架/私密并标记 `err.isUserFacing = true`）才对外抛出解析失败。
2. **增量新增，禁止删除已有有效兜底**：每次分析并修复解析失败时，**严禁删掉现有仍可能生效的兜底链路**；应将新发现的通用解法以增量方式加入策略链（成功率更高的新方案可前置为主方案，原方案顺延降级为下一级备用）。
3. **只做通用解法**：除确认原示例作品被作者删除/设为私密外，禁止仅换示例链接或针对单条 URL 写特判。
4. **必须沉淀故障台账**：每次解析故障排查与兜底增强完成后，必须按 `.agents/skills/daily-health-check-fix/SKILL.md` 将根因、新增兜底策略与实测结果追加写入 `.agents/skills/daily-health-check-fix/references/incident-log.md`。

## 添加新平台的步骤

1. 在 `src/utils/platforms/` 创建 `xxxParser.js`，实现 `parseUrl(shareUrl)`，使用 `getRandomUA()`；
2. 在 `src/utils/platformProcessor.js` 注册解析器与域名识别规则；
3. 在 `src/utils/mpConfig.js` 与 `src/utils/examples.js` 补充平台元信息与示例；
4. 若涉及全新媒体 CDN 顶级域名后缀，同步补充 `src/utils/directDomains.js` 和 `cf-worker/worker.js` 中的 `ALLOWED_HOST_SUFFIXES`。

## 数据库

本地 SQLite（Node 22 内置 `node:sqlite`，开启 WAL 模式），由 `src/utils/db.js` 管理，默认路径 `data/dou.sqlite`（可通过环境变量 `SQLITE_PATH` 自定义；Docker 部署挂载 `/app/data`）：

- `parse_records`：`id`, `openid`, `platform`, `media_type`, `client_source`, `url`, `title`, `created_at`
- `proxy_fallback_domains`：`id`, `host`, `platform`, `media_type`, `source`, `reason`, `sample_url`, `hit_count`, `last_notified_at`, `created_at`, `updated_at`

## 维护与提交规范

1. 修改解析器、`examples.js`、`directDomains.js`（`DIRECT_DOMAINS`）、`mpConfig.js` 时，**只需改 `src/` 一处，无需同步 `cf-worker/worker.js`**。
2. **微信小程序 `downloadFile` 合法域名上限为 200 个**（强制事实，非旧版 20 个）：凡实测支持直连（微信 Referer 与 Web CORS 放行）的官方 CDN 子域名均可放心增量补充到 `src/utils/directDomains.js` 的 `DIRECT_DOMAINS` 中，严禁误按 20 个上限做删减或提醒。
3. 仅当新增**全新平台主域名后缀（`ALLOWED_HOST_SUFFIXES`）**或调整代理转发头/限流规则时，才需要同步更新 `cf-worker/worker.js`。
4. **中文提交规范**：所有 Git 提交信息（`git commit -m`）必须使用**中文**描述（如 `feat:`、`fix:`、`refactor:`、`perf:`、`chore:`），严禁使用纯英文提交信息。
