---
name: "daily-health-check-fix"
description: "每日解析自检异常排查、修复、兜底增强与故障台账沉淀 — 当用户贴出 Dou 每日自检报告、反馈某平台解析或下载异常、或要求降低自检出错率时触发"
---

# 每日解析自检异常修复与兜底沉淀（daily-health-check-fix）

本 Skill 用于在收到 Dou 项目每日解析自检报告（邮件 / GitHub Actions 日志）或线上解析异常反馈时，执行**标准化排查 → 增量修复与多级兜底增强 → 单源站规范自检 → 实测验收 → 故障台账沉淀**的完整闭环，使各平台各类型的解析兜底能力持续增强、自检出错率持续下降。

---

## 核心原则

1. **先查台账再动手**：每次排查前，必须先读取 [references/incident-log.md](references/incident-log.md)，确认是否命中已知故障模式或历史兜底经验。
2. **多级兜底、增量增强（强制）**：
   - 每个平台的各类型（视频 / 图文）必须按「主方案 → 备用方案 1 → 备用方案 2 → …」逐级降级，**仅当全部方案均失败**（或明确判定作品已删除/下架/私密并标记 `err.isUserFacing = true`）才对外抛错。
   - **禁止**只换一条示例链接敷衍了事（确认原作品已删除/设私密除外），也**严禁直接删除已有仍可能生效的旧兜底策略**；更高成功率的新方案可前置为主方案，旧方案顺延降级为下一级兜底。
3. **遵循单源站架构（以 `AGENTS.md` 为准）**：
   - `src/`（Vercel 香港 `hkg1`，`https://douyin.vues.cn`）是解析器、`examples.js`、`directDomains.js`（`DIRECT_DOMAINS`）、`mpConfig.js` 与 `healthCheck.js` 的**唯一维护点**，修改解析逻辑或示例时**只需改 `src/`，严禁把解析器复制回 `cf-worker/worker.js`**。
   - `cf-worker/worker.js`（`https://download.vues.cn`）仅为极简流式代理与边缘缓存透传网关；**仅当新增全新媒体 CDN 主域名后缀（`ALLOWED_HOST_SUFFIXES`）或调整代理请求头/大小限制时**，才同步更新 `cf-worker/worker.js`。
4. **每次必留痕**：每次修复完成后，**必须**将排查过程、根因分类、修复方案与新增兜底规则追加写入 [references/incident-log.md](references/incident-log.md)。

---

## 标准执行流程（6 步闭环）

### 第一步：读取历史台账与解析异常报告
1. 读取 [references/incident-log.md](references/incident-log.md)，对照历史已知问题。
2. 从用户提供的自检报告或具体失败链接中逐条提取异常项：`平台 / 类型`、`耗时`、`具体错误信息`。

### 第二步：复现定位与根因分类
对每一条异常，使用 `node` / `curl` 实测以下链路，精准定位根因：
- 测试线上网关入口：`POST https://download.vues.cn/api/parse`（`{ shareText, direct: 1, nocache: 1 }`）
- 对比主站源站入口：`POST https://douyin.vues.cn/api/parse`（`{ shareText, direct: 1 }`）
- 测试短链重定向：`curl -sI <短链>`（判断作品是否已下架/404）
- 测试解析出的媒体直链：同时测试 `HEAD` 与 `GET + Range: bytes=0-1023`（区分真 404 还是 CDN 禁 HEAD），并测试 `GET https://download.vues.cn/api/proxyFile?url=<媒体直链>`（检查白名单与防盗链 Referer）。

将根因归入以下 5 类之一：
| 分类 | 典型表现 | 标准处理方向 |
| --- | --- | --- |
| **A. 示例作品失效** | 原作品被删除/下架/设为私密/404 | 确认解析器对其他同平台链接正常后，仅替换 `src/utils/examples.js` 中的示例链接 |
| **B. 平台风控 / 接口变更** | 403/412/滑块验证/JSON 路径变化 | 在对应 `*Parser.js` 中**增量新增一级通用兜底策略**（多 API 源、多 UA/蜘蛛池、H5/桌面双策略等），保留原有有效链路顺序降级 |
| **C. CDN 特性 / 校验误报** | 禁 `HEAD` 返回 404/405、需特定 `Referer` | 在 `src/utils/healthCheck.js` 补全探测降级（如 Range GET），并在源站与 Worker 代理层补充对应 `Referer` |
| **D. 代理白名单 / 直连域名遗漏** | `/api/proxyFile` 返回 403 或下载触发降级告警 | 全新主域名后缀同步加入 `src/utils/directDomains.js` 与 `cf-worker/worker.js` 的 `ALLOWED_HOST_SUFFIXES`；新增精确直连子域名仅加 `src/utils/directDomains.js` 的 `DIRECT_DOMAINS` 并提醒配微信小程序后台 `downloadFile` 合法域名（**上限 200 个**，非旧版 20 个） |
| **E. 基础设施 / DNS / 超时** | `Could not resolve host`、SSL 握手失败、超时 | 检查 Cloudflare DNS 记录（`douyin`、`download`）、Vercel/Worker 部署状态与请求超时配置 |

### 第三步：实施修复与兜底增强
修改代码时遵循：
- 保持 `Dou` 代码规范：CommonJS、单引号、无分号、Tab 缩进（宽度 4）、行宽 100、无尾逗号。
- 优先增加**可复用的通用兜底策略**，确认各策略异常均被捕获并流转到下一级，仅明确用户向错误（如已删除/私密，`err.isUserFacing = true`）允许提前中断。
- 检查是否影响 Web 端（`src/views/index/index.ejs`）或小程序 `DouMP`（如返回结构、直连域名或媒体格式兼容性）。

### 第四步：架构与规范自检
运行以下检查，确保零遗漏：
1. 核对未将解析器或 `EXAMPLE_LINKS` 冗余复制进 `cf-worker/worker.js`；若新增了 `ALLOWED_HOST_SUFFIXES`，确认 `src/utils/directDomains.js` 与 `cf-worker/worker.js` 保持一致。
2. 确认修改后的解析器仍保留完整的多级兜底顺序，且不会吞掉 `isUserFacing` 提示。
3. 执行 `npm run lint`，确保无任何 ESLint / Prettier 报错。

### 第五步：端到端实测验收
- 对本次涉及的每一个异常项，实际调用解析器与接口验证：
  - 解析返回 `success: true`，`project.type` 与预期一致，`url_list` 非空；
  - 模拟主方案失败时能正常降级到新增兜底方案并返回一致的统一结构；
  - 媒体直链 `HEAD` 或 `Range GET` 返回 `200`/`206` 且 `content-type` 非 `text/html`；
  - 如新增了 CDN 域名，验证 `/api/proxyFile` 返回 `200`/`206` 且无 403。

### 第六步：沉淀修复记录到故障台账
在 [references/incident-log.md](references/incident-log.md) 顶部（按时间倒序）追加一条记录，格式如下：

```markdown
### YYYY-MM-DD | <平台 · 类型> — <简短故障标题>
- **自检报错**：`<原始错误信息>`
- **根因分类**：`<A/B/C/D/E>` — <一句话说明根本原因>
- **修复与兜底措施**：
  - <具体代码修复点>
  - <新增的防复发多级兜底策略>
- **涉及文件**：`<文件路径列表>`
- **验证结果**：<实测状态码/耗时/资源数>
```

记录完成后，向用户简明汇报：**根因 → 修复与新增兜底链 → 实测结果 → 已更新台账**，并确认提交推送（提交信息必须使用中文）。
