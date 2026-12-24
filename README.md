# 🎬 Dou — 多平台无水印视频/图集解析下载服务

基于 **Koa2 + Cloudflare Worker** 的多平台视频/图集无水印解析与下载服务，支持抖音、小红书、快手、B站、今日头条，同时服务 Web 端与微信小程序（`DouMP`）。

- 🔗 **多平台无水印解析**：提取视频、图集、标题、作者与统计数据
- 🚀 **直连优先 + 自动降级代理**：Web 与小程序优先直连国内平台 CDN（零服务器流量成本），失败或防盗链自动降级走流式代理
- ⚙️ **全配置后端化**：直连白名单、大小限制、小程序文案/平台/公告/分享图均在 `src/` 一处维护，免发版热更新
- 📧 **每日自检与降级域名告警**：定时自检所有平台并邮件汇总，遇到未配置新 CDN 子域名自动发邮件提醒

---

## 生产架构

- **主站业务源站（自有 Linux 服务器 · Docker `7777` 端口，`https://douyin.vues.cn`）**：`src/` 承载全部解析器、内存缓存、配置、本地 SQLite 数据存储与每日定时自检/备份邮件通知；外部通过腾讯云 EdgeOne Pages 边缘函数免备案提供 HTTPS 入口。
- **极简边缘代理网关（Cloudflare Worker，`https://download.vues.cn`）**：`cf-worker/worker.js` 仅负责大文件流式下载代理（省服务器带宽）、风控兜底边缘抓取中继与兼容透传。
- **直连白名单远程托管（阿里云 OSS）**：`config/direct-domains.json` 在 `git commit` 时自动同步上传 OSS 并触发线上秒级热刷新，新增直连域名无需重启 Docker。

---

## 🔗 线上常用入口汇总

| 类别 | 用途 | 链接 |
| --- | --- | --- |
| **Web 页面** | 解析工具首页 | https://douyin.vues.cn/ |
| **运维看板** | CDN 域名碰撞频率、命名规律与 0 命中统计页 | https://douyin.vues.cn/domain-stats |
| **白名单接口** | 查看当前直连域名白名单 | https://douyin.vues.cn/api/direct-domains |
| **白名单热刷新** | 立即强制从 OSS 拉取最新白名单 | https://douyin.vues.cn/api/direct-domains?refresh=1 |
| **统计接口** | 获取域名碰撞与规律统计 JSON | https://douyin.vues.cn/api/domain-stats |
| **配置接口** | 查看大小限制、直连白名单与小程序远程配置 | https://douyin.vues.cn/api/config |
| **示例接口** | 获取各平台示例链接与 `mpConfig` | https://douyin.vues.cn/api/examples |
| **历史记录** | 分页查看解析历史记录 | https://douyin.vues.cn/api/records?page=1&pageSize=20 |
| **解析自检** | 手动触发全平台解析自检（末尾加 `?notify=1` 发邮件） | https://douyin.vues.cn/api/health-check |
| **代理网关** | Cloudflare Worker 健康检查 | https://download.vues.cn/health |
| **OSS 源文件** | 阿里云 OSS 直连域名白名单 JSON | https://daipeng2020.oss-cn-beijing.aliyuncs.com/douyin/config/direct-domains.json |

---

## 快速运行

```bash
npm install
npm run dev     # 开发模式（热重载，默认端口 7777）
npm start       # 生产模式启动
npm run lint    # ESLint 检查与自动修复
```

详细接口说明见 [API.md](API.md)，数据库与运维指南见 [DATABASE.md](DATABASE.md)，Linux 部署指南见 [DEPLOY.md](DEPLOY.md)，各平台逆向解析思路见 [平台解析思路.md](平台解析思路.md)，AI 与架构开发规范见 [AGENTS.md](AGENTS.md)。

---

## 环境变量说明

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| `SQLITE_PATH` | SQLite 数据库文件路径 | `data/dou.sqlite` |
| `MAX_DOWNLOAD_SIZE_MB` | 单文件下载大小上限（MB），设为 `0` 表示不限制 | `100` |
| `MP_NOTICE` | 小程序首页顶部临时公告（为空不显示） | `""` |
| `WX_APP_ID` / `WX_APP_SECRET` | 微信小程序登录凭据 | 内置默认值 |
| `MAIL_USER` / `MAIL_PASS` / `REPORT_EMAIL` | QQ SMTP 发信账号、授权码与自检告警收件箱 | 内置默认值 |

---

## ⏰ 每日解析自检

生产环境启动时由 `node-cron` 自动挂载每日北京时间 `15:00`（`0 15 * * *`）全平台解析与直连可用性自检并发送邮件报告，也可手动请求 `GET /api/health-check?notify=1` 触发。详细部署见 [DEPLOY.md](DEPLOY.md)。

---

## Docker 运行

```bash
docker build -t douyin-server .
docker run -d -p 7777:7777 --name douyin-app douyin-server
```
