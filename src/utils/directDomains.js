/**
 * 经实测支持直连下载（微信 Referer 放行 + Web CORS 放行）的官方媒体 CDN 精确子域名列表
 * 单一维护点（Cloudflare Worker 已瘦身为极简代理与透传网关，新增直连子域名只需改本文件，无需同步 Worker）：
 * 1. /api/parse 自动据此下发 project.direct_flags 供小程序零硬编码消费
 * 2. 每日自检与线上代理降级告警据此识别“尚未配置的新增 CDN 子域名”
 *
 * 注意：
 * - 微信小程序后台 downloadFile 合法域名上限为 **200 个**（非旧版 20 个），可放心增量收录全部实测支持直连的官方 CDN 子域名
 * - 仅在新增全新主域名后缀（ALLOWED_HOST_SUFFIXES）时，需同步更新 cf-worker/worker.js
 */

const axios = require('axios')

// 允许代理的官方媒体 CDN 主域名后缀（与 cf-worker/worker.js 保持一致，防接口滥用）
const ALLOWED_HOST_SUFFIXES = [
	'douyinpic.com',
	'douyinvod.com',
	'douyin.com',
	'iesdouyin.com',
	'365yg.com',
	'bytedance.com',
	'bytecdn.com',
	'bytetos.com',
	'snssdk.com',
	'amemv.com',
	'zjcdn.com',
	'toutiaoimg.com',
	'toutiaovod.com',
	'toutiaostatic.com',
	'toutiao.com',
	'ixigua.com',
	'xhscdn.com',
	'xiaohongshu.com',
	'rednotecdn.com',
	'rednote.com',
	'yximgs.com',
	'kuaishou.com',
	'kwimgs.com',
	'kwaicdn.com',
	'chenzhongtech.com',
	'bilivideo.com',
	'bilivideo.cn',
	'hdslb.com',
	'bilibili.com',
	'akamaized.net',
	'szbdyd.com'
]

// 已知因强防盗链（Referer 校验）必然需要走代理的域名特征（如 B 站）
const ALWAYS_PROXY_HOST_PATTERN = /bilivideo\.|hdslb\.com|akamaized\.net|bilibili\.com/i
// 已知为平台 302 调度中转接口（带微信 Referer 返回空 JSON 且无 CORS，只能走代理且不应提醒加入直连白名单）
const NON_DIRECT_RELAY_HOST_PATTERN = /(?:^|\.)amemv\.com$|^aweme\.snssdk\.com$/i

// 阿里云 OSS 远程直连域名配置地址（支持环境变量 DIRECT_DOMAINS_OSS_URL 覆盖，设为 off 可禁用远程拉取）
const DEFAULT_DIRECT_DOMAINS_OSS_URL =
	'https://daipeng2020.oss-cn-beijing.aliyuncs.com/douyin/config/direct-domains.json'
const OSS_REFRESH_INTERVAL_MS = 5 * 60 * 1000

function loadLocalFallbackDomains() {
	try {
		const list = require('../../config/direct-domains.json')
		return Array.isArray(list)
			? list.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
			: []
	} catch {
		return []
	}
}

// 运行时生效的直连子域名清单（启动时如有本地 JSON 则先作兜底，随后以 OSS 最新全量列表覆盖）
const DIRECT_DOMAINS = loadLocalFallbackDomains()
let directDomainSet = new Set(DIRECT_DOMAINS)
let lastOssRefreshAt = 0
let ossRefreshInFlight = null

function applyDirectDomains(domains) {
	const cleaned = Array.from(new Set(domains.map((d) => extractHostname(d)).filter(Boolean)))
	if (cleaned.length === 0) return DIRECT_DOMAINS
	DIRECT_DOMAINS.splice(0, DIRECT_DOMAINS.length, ...cleaned)
	directDomainSet = new Set(cleaned)
	return cleaned
}

function getDirectDomainsOssUrl() {
	const raw = (process.env.DIRECT_DOMAINS_OSS_URL || DEFAULT_DIRECT_DOMAINS_OSS_URL).trim()
	if (!raw || raw.toLowerCase() === 'off' || raw === '0') return ''
	return raw
}

/**
 * 从阿里云 OSS 热拉取最新直连白名单（追加时间戳+随机串防缓存，失败自动保留当前列表）
 */
async function refreshDirectDomainsFromOss({ force = false } = {}) {
	const baseUrl = getDirectDomainsOssUrl()
	if (!baseUrl) {
		return { updated: false, source: 'local', count: DIRECT_DOMAINS.length }
	}
	const now = Date.now()
	if (!force && lastOssRefreshAt && now - lastOssRefreshAt < OSS_REFRESH_INTERVAL_MS) {
		return { updated: false, source: 'cache', count: DIRECT_DOMAINS.length }
	}
	if (ossRefreshInFlight) return ossRefreshInFlight

	ossRefreshInFlight = (async () => {
		try {
			const sep = baseUrl.includes('?') ? '&' : '?'
			const rand = Math.random().toString(36).slice(2, 8)
			const bustUrl = `${baseUrl}${sep}t=${Date.now()}&r=${rand}`
			const resp = await axios.get(bustUrl, {
				timeout: 6000,
				headers: {
					'Cache-Control': 'no-cache',
					Pragma: 'no-cache'
				},
				validateStatus: () => true
			})
			if (resp.status !== 200 || !Array.isArray(resp.data)) {
				throw new Error(`HTTP ${resp.status} 或 JSON 格式非数组`)
			}
			const merged = applyDirectDomains(resp.data)
			lastOssRefreshAt = Date.now()
			return { updated: true, source: 'oss', count: merged.length }
		} catch (err) {
			console.warn('[directDomains] 从 OSS 拉取白名单失败，继续使用当前列表:', err.message)
			return {
				updated: false,
				source: 'fallback',
				error: err.message,
				count: DIRECT_DOMAINS.length
			}
		} finally {
			ossRefreshInFlight = null
		}
	})()

	return ossRefreshInFlight
}

function startDirectDomainsAutoRefresh() {
	if (!getDirectDomainsOssUrl()) return null
	refreshDirectDomainsFromOss({ force: true }).catch(() => {})
	const timer = setInterval(() => {
		refreshDirectDomainsFromOss({ force: true }).catch(() => {})
	}, OSS_REFRESH_INTERVAL_MS)
	if (typeof timer.unref === 'function') timer.unref()
	return timer
}

// 单文件下载大小限制配置（单位：MB；支持通过环境变量 MAX_DOWNLOAD_SIZE_MB 覆盖，设为 0 表示不限制）
const DEFAULT_MAX_DOWNLOAD_SIZE_MB = 100

function getDownloadConfig() {
	let maxMB = DEFAULT_MAX_DOWNLOAD_SIZE_MB
	const envVal = process.env.MAX_DOWNLOAD_SIZE_MB
	if (envVal !== undefined && envVal !== '') {
		const parsed = Number(envVal)
		if (!Number.isNaN(parsed) && parsed >= 0) {
			maxMB = parsed
		}
	}
	const maxBytes = maxMB > 0 ? Math.round(maxMB * 1024 * 1024) : 0
	const limitMsg =
		maxMB > 0 ? `当前视频超过 ${maxMB}MB，受小程序平台规则限制，暂不支持直接下载保存。` : ''
	return {
		maxDownloadSizeMB: maxMB,
		maxDownloadSizeBytes: maxBytes,
		maxDownloadLimitMsg: limitMsg
	}
}

function extractHostname(urlOrHost) {
	if (!urlOrHost) return ''
	const raw = String(urlOrHost).trim()
	if (!raw) return ''
	try {
		if (/^https?:\/\//i.test(raw)) {
			return new URL(raw).hostname.toLowerCase()
		}
		return new URL(`https://${raw}`).hostname.toLowerCase()
	} catch {
		return ''
	}
}

function isAllowedMediaHost(hostname) {
	const h = extractHostname(hostname)
	if (!h) return false
	return ALLOWED_HOST_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`))
}

function isAlwaysProxyHost(urlOrHost, platform = '') {
	if (String(platform).toLowerCase() === 'bilibili') return true
	const h = extractHostname(urlOrHost)
	return Boolean(h && ALWAYS_PROXY_HOST_PATTERN.test(h))
}

function isNonDirectRelayHost(urlOrHost) {
	const h = extractHostname(urlOrHost)
	return Boolean(h && NON_DIRECT_RELAY_HOST_PATTERN.test(h))
}

function isDirectDomain(urlOrHost) {
	const h = extractHostname(urlOrHost)
	return Boolean(h && directDomainSet.has(h))
}

/**
 * 当代理上报未携带 platform 时，根据媒体 CDN 域名自动反推所属平台
 */
function inferPlatformFromHost(urlOrHost) {
	const h = extractHostname(urlOrHost)
	if (!h) return 'unknown'
	if (/(?:^|\.)(xhscdn\.com|xiaohongshu\.com|rednotecdn\.com|rednote\.com)$/i.test(h)) {
		return 'xiaohongshu'
	}
	if (
		/(?:^|\.)(kwimgs\.com|yximgs\.com|kuaishou\.com|kwaicdn\.com|chenzhongtech\.com)$/i.test(h)
	) {
		return 'kuaishou'
	}
	if (ALWAYS_PROXY_HOST_PATTERN.test(h)) {
		return 'bilibili'
	}
	if (
		/(?:^|\.)(toutiaoimg\.com|toutiaovod\.com|toutiaostatic\.com|toutiao\.com|ixigua\.com)$/i.test(
			h
		)
	) {
		return 'toutiao'
	}
	if (
		/(?:^|\.)(douyinpic\.com|douyinvod\.com|douyin\.com|iesdouyin\.com|zjcdn\.com|365yg\.com|bytecdn\.com|bytetos\.com|snssdk\.com|amemv\.com)$/i.test(
			h
		)
	) {
		return 'douyin'
	}
	return 'unknown'
}

/**
 * 当代理上报未携带 mediaType 时，根据域名与 URL 路径特征自动反推媒体类型（video / image）
 */
function inferMediaTypeFromUrl(urlOrHost, rawUrl = '') {
	const h = extractHostname(urlOrHost || rawUrl)
	const u = String(rawUrl || urlOrHost || '')
	if (
		/\.(mp4|m3u8|flv|mov|webm)(?:[?#]|$)/i.test(u) ||
		/mime_type=video/i.test(u) ||
		/\/(?:video|stream|pre_post)\//i.test(u) ||
		/^(?:sns-v\d+\.rednotecdn\.com|sns-video-|sns-bak-v\d+\.|t[xy]mov\d*\.|v\d+-)/i.test(h) ||
		/(?:douyinvod|toutiaovod|bilivideo)/i.test(h)
	) {
		return 'video'
	}
	if (
		/\.(jpg|jpeg|png|webp|gif|heic|avif)(?:[?#]|$)/i.test(u) ||
		/\/atlas\/|notes_pre_post|!nd_|!rnh5/i.test(u) ||
		/(?:douyinpic\.com|sns-webpic|sns-web-i\d+\.rednotecdn\.com|sns-img-|yximgs\.com|toutiaoimg\.com|hdslb\.com)/i.test(
			h
		)
	) {
		return 'image'
	}
	return 'unknown'
}

const { getPlatformMeta } = require('./mpConfig')

/**
 * 为解析结果计算并挂载下载元信息（供客户端零硬编码消费）：
 * - project.direct_flags: url_list 每一项是否支持小程序直连
 * - project.preview_use_proxy: 视频预览是否需要走代理（避免前端写死平台判断）
 * - project.download_limit_msg: 视频超过后端大小限制时的提示文案（未超限或设为 0 时为空字符串）
 * - platform_name / platform_icon: 平台中文名与图标，新增平台免发版
 * @param {Object} videoInfo - 解析结果对象
 * @param {boolean} isDirectMode - 本次请求是否为 direct=1 原始直链模式
 */
function attachDirectFlags(videoInfo, isDirectMode = true) {
	if (!videoInfo || !videoInfo.project || !Array.isArray(videoInfo.project.url_list)) {
		return videoInfo
	}
	const platform = videoInfo.platform || ''
	const platformMeta = getPlatformMeta(platform)
	videoInfo.platform_name = videoInfo.platform_name || platformMeta.name
	videoInfo.platform_icon = videoInfo.platform_icon || platformMeta.icon

	videoInfo.project.direct_flags = videoInfo.project.url_list.map((url) => {
		if (!isDirectMode || !url) return false
		if (String(url).includes('/api/proxyFile?url=')) return false
		if (isAlwaysProxyHost(url, platform) || isNonDirectRelayHost(url)) return false
		return isDirectDomain(url)
	})

	const firstUrl = videoInfo.project.url_list[0] || ''
	videoInfo.project.preview_use_proxy =
		videoInfo.project.type === 'video' &&
		isDirectMode &&
		Boolean(
			firstUrl && (isAlwaysProxyHost(firstUrl, platform) || isNonDirectRelayHost(firstUrl))
		)

	const { maxDownloadSizeBytes, maxDownloadLimitMsg } = getDownloadConfig()
	const firstSize = Array.isArray(videoInfo.project.size_list)
		? videoInfo.project.size_list[0]
		: 0
	videoInfo.project.download_limit_msg =
		videoInfo.project.type === 'video' &&
		maxDownloadSizeBytes > 0 &&
		typeof firstSize === 'number' &&
		firstSize > maxDownloadSizeBytes
			? maxDownloadLimitMsg
			: ''

	return videoInfo
}

module.exports = {
	ALLOWED_HOST_SUFFIXES,
	ALWAYS_PROXY_HOST_PATTERN,
	NON_DIRECT_RELAY_HOST_PATTERN,
	DIRECT_DOMAINS,
	DEFAULT_MAX_DOWNLOAD_SIZE_MB,
	getDownloadConfig,
	extractHostname,
	isAllowedMediaHost,
	isAlwaysProxyHost,
	isNonDirectRelayHost,
	isDirectDomain,
	inferPlatformFromHost,
	inferMediaTypeFromUrl,
	attachDirectFlags,
	refreshDirectDomainsFromOss,
	startDirectDomainsAutoRefresh
}
