---
name: "source-command-add-parser"
description: "添加新平台解析器 — 创建多级兜底解析器类、注册到调度器、补充域名与示例配置"
---

# 添加新平台解析器（source-command-add-parser）

当需要为 Dou 新增平台解析支持或重构某平台解析器时使用本 Skill。全部架构与维护规范以根目录 `AGENTS.md` 为准。

---

## 核心要求：多级兜底策略链（强制）

- 每个平台解析器针对其支持的内容类型（视频 / 图文）均须设计**策略链（主方案 → 备用方案 1 → 备用方案 2 → …）**，逐级降级，**仅当全部策略均失败**（或明确判定作品已删除/私密并设置 `err.isUserFacing = true`）才抛出异常。
- 后续遇到风控或字段变更时，按增量方式往 `strategies` 中前置或追加新策略，**严禁直接删除仍有兜底价值的旧策略**。

---

## 第一步：创建解析器文件

在 `src/utils/platforms/` 下创建 `{platform}Parser.js`（只需在 `src/` 维护，无需同步 `cf-worker/worker.js`）：

### 多级兜底解析器骨架

```javascript
const axios = require('axios')
const { getRandomUA } = require('../userAgents')
const { resolveRedirectUrl } = require('../resolveRedirect')

class PlatformParser {
	async parseUrl(shareUrl) {
		// 1. 若尚未包含作品 ID，先轻量解析 302 重定向
		const realUrl = await resolveRedirectUrl(shareUrl, { 'User-Agent': getRandomUA() })

		// 2. 提取内容 ID（根据目标平台 URL 规则调整）
		const idMatch = realUrl.match(/\/path\/([\w-]+)/)
		if (!idMatch) throw new Error('无法提取内容ID')
		const contentId = idMatch[1]

		// 3. 多级兜底策略链：主方案 -> 备用方案 1 -> 备用方案 2，全部失败才抛错
		const strategies = [
			{ name: '主接口策略', run: () => this.fetchByPrimaryApi(contentId, realUrl) },
			{ name: '移动端H5兜底', run: () => this.fetchByMobilePage(contentId, realUrl) }
		]

		let lastError = null
		for (const strategy of strategies) {
			try {
				const result = await strategy.run()
				if (result && result.project?.url_list?.length > 0) {
					return result
				}
			} catch (err) {
				// 明确的作品已删除/私密等用户向提示直接透传，避免无意义继续重试
				if (err.isUserFacing) throw err
				lastError = err
				console.warn(`[PlatformParser] ${strategy.name} 失败:`, err.message)
			}
		}

		throw lastError || new Error(`所有解析策略均未提取到有效资源 (id: ${contentId})`)
	}

	async fetchByPrimaryApi(contentId, realUrl) {
		// 实现主方案并调用 this.toUnifiedFormat(...)
		throw new Error(`未实现主方案 (${contentId}, ${realUrl})`)
	}

	async fetchByMobilePage(contentId, realUrl) {
		// 实现备用兜底方案并调用 this.toUnifiedFormat(...)
		throw new Error(`未实现兜底方案 (${contentId}, ${realUrl})`)
	}
}

module.exports = PlatformParser
```

### 统一输出格式

```javascript
{
	project: {
		project_id: String,
		title: String,
		desc: String,
		type: 'video' | 'image',
		cover: String,
		url_list: String[],
		size_list: Number[] // 可选：若接口自带文件字节数可直接填充，跳过 HEAD 探测
	},
	author: {
		author_id: String,
		nickname: String,
		avatar: String
	},
	statistics: {
		digg_count: Number,
		comment_count: Number,
		share_count: Number,
		collect_count: Number
	},
	platform: String
}
```

---

## 第二步：注册与配套配置

1. **调度器注册**：编辑 `src/utils/platformProcessor.js`，导入并注册到 `this.parsers`，在 `detectPlatform()` 中补充域名识别规则。
2. **平台元信息与示例**：在 `src/utils/mpConfig.js` 补充平台中文名与图标，在 `src/utils/examples.js` 补充示例分享链接（接口与每日自检共用）。
3. **媒体 CDN 域名配置**：
   - 若涉及全新主域名后缀，同步补充 `src/utils/directDomains.js` 和 `cf-worker/worker.js` 中的 `ALLOWED_HOST_SUFFIXES`；
   - 经实测支持直连的精确子域名写入 `src/utils/directDomains.js` 的 `DIRECT_DOMAINS`，强防盗链域名补充 `ALWAYS_PROXY_HOST_PATTERN`。

---

## 现有平台实现参考

| 平台 | 解析器 | 现行多级方案概览 |
| --- | --- | --- |
| 抖音 | `douyinParser.js` | JSON-LD（5 蜘蛛 UA × 双域名分批竞速） / `iesdouyin slidesinfo` / `aweme/detail` / H5 `_ROUTER_DATA` |
| 小红书 | `xiaohongshuParser.js` | 桌面端 HTML → 移动端 H5 HTML（提取 `__INITIAL_STATE__` / `__INITIAL_SSR_STATE__`） |
| 快手 | `kuaishouParser.js` | 分享页 HTML 递归提取 `window.INIT_STATE`（`mainMvUrls` / `atlas`） |
| B 站 | `bilibiliParser.js` | `m.bilibili.com` 提取 `__INITIAL_STATE__` + `playurl` 四档清晰度降级（`80→64→32→16`） |
| 今日头条 | `toutiaoParser.js` | `m.toutiao.com/info/v2/` + `VOD API` / `play_url_list` → 抖音同步源自动走 `DouyinParser` 兜底 |

---

## 编码规范与常见陷阱

- **代码风格**：CommonJS、单引号、无分号、Tab 缩进（宽度 4）、行宽 100、无尾逗号；修改后执行 `npm run lint`。
- **命名规范**：文件名 `{platform}Parser.js`（小写驼峰），类名 `{Platform}Parser`（大写驼峰）。
- **`getRandomUA()` 不能直接对象展开**：`getRandomUA()` 返回字符串而非对象，必须写成 `{ 'User-Agent': getRandomUA() }`，不能写成 `{ ...getRandomUA() }`。
