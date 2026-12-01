# 🎬 Dou — 多平台无水印视频/图集解析下载服务

基于 **Koa2 + Cloudflare Worker** 的多平台视频/图集无水印解析与下载服务，支持抖音、小红书、快手、B站、今日头条，同时服务 Web 端与微信小程序（`DouMP`）。

- 🔗 **多平台无水印解析**：提取视频、图集、标题、作者与统计数据
- 🚀 **直连优先 + 自动降级代理**：Web 与小程序优先直连国内平台 CDN（零服务器流量成本），失败或防盗链自动降级走流式代理
- ⚙️ **全配置后端化**：直连白名单、大小限制、小程序文案/平台/公告/分享图均在 `src/` 一处维护，免发版热更新
- 📧 **每日自检与降级域名告警**：定时自检所有平台并邮件汇总，遇到未配置新 CDN 子域名自动发邮件提醒

---

## 生产架构

- **主站业务源站（Vercel · 香港 `hkg1`）**：`src/` 承载全部解析器、配置、数据库读写（Neon PostgreSQL）与邮件通知。
- **边缘代理网关（Cloudflare Worker · 靠近香港 `aws:ap-east-1`）**：`cf-worker/worker.js` 仅做无 4.5MB 限制的流式代理与 `/api/parse`、`/api/examples` 边缘缓存透传。

---

## 快速运行

```bash
npm install
npm run dev     # 开发模式（热重载，默认端口 7777）
npm start       # 生产模式启动
npm run lint    # ESLint 检查与自动修复
```

详细接口说明见 [API.md](API.md)，各平台逆向解析思路见 [平台解析思路.md](平台解析思路.md)，AI 与架构开发规范见 [AGENTS.md](AGENTS.md)。

---

## 环境变量说明

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `POSTGRES_URL` | Neon PostgreSQL 连接串 | 未配置时跳过数据库写入 |
| `MAX_DOWNLOAD_SIZE_MB` | 单文件下载大小上限（MB），设为 `0` 表示不限制 | `100` |
| `MP_NOTICE` | 小程序首页顶部临时公告（为空不显示） | `""` |
| `WX_APP_ID` / `WX_APP_SECRET` | 微信小程序登录凭据 | 内置默认值 |
| `MAIL_USER` / `MAIL_PASS` / `REPORT_EMAIL` | QQ SMTP 发信账号、授权码与自检告警收件箱 | 内置默认值 |

---

## ⏰ 每日解析自检

项目已配置 GitHub Actions 工作流 `.github/workflows/daily-health-check.yml`（每日北京时间 `15:00` 执行）：

1. 在仓库 `Settings → Secrets and variables → Actions → Variables` 中配置 `HEALTH_CHECK_URL`（如 `https://douyin.vues.cn/api/health-check?notify=1`）；
2. 支持在 `Actions → Daily Parser Health Check` 手动点击 `Run workflow` 立即执行一次自检并发送邮件报告。

---

## Docker 运行

```bash
docker build -t douyin-server .
docker run -d -p 7777:7777 --name douyin-app douyin-server
```
