# CLAUDE.md

请遵循 [AGENTS.md](./AGENTS.md) 中的全部项目架构、代码风格与提交规范（唯一真相来源）。

核心提醒：
- 主站 `src/`（自有服务器 Docker，`douyin.vues.cn`）为解析器、缓存、示例、直连白名单、小程序远程配置与定时自检的唯一维护点；`cf-worker/worker.js` 仅为极简流式代理与边缘抓取中继网关，仅在新增主域名后缀（`ALLOWED_HOST_SUFFIXES`）或调整代理转发头时才需同步。
- **微信小程序 `downloadFile` 合法域名上限为 200 个**（强制事实，非旧版 20 个），可放心增量收录实测支持直连的官方 CDN 子域名。
- 所有 `git commit` 提交信息必须使用**中文**编写。
