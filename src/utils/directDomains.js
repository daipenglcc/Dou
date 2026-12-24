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

// 基于现有各平台示例链接（国内外节点双端实测）提取的精确直连子域名清单
const DIRECT_DOMAINS = [
	// 抖音 / 今日头条（视频）
	'v3-dy-o.zjcdn.com',
	'v5-dy-o.zjcdn.com',
	'v9-dy-o.zjcdn.com',
	'v5-dy-ov-experiment.zjcdn.com',
	'v5-se-gddgtc-default.365yg.com',
	'v5-se-jltc-default.365yg.com',
	'v95-aw-default.365yg.com',
	'v1-default.365yg.com',
	'v2-default.365yg.com',
	'v3-default.365yg.com',
	'v4-default.365yg.com',
	'v5-default.365yg.com',
	'v6-default.365yg.com',
	'v7-default.365yg.com',
	'v8-default.365yg.com',
	'v9-default.365yg.com',
	'v10-default.365yg.com',
	'v11-default.365yg.com',
	'v12-default.365yg.com',
	'v13-default.365yg.com',
	'v14-default.365yg.com',
	'v15-default.365yg.com',
	'v16-default.365yg.com',
	'v17-default.365yg.com',
	'v18-default.365yg.com',
	'v19-default.365yg.com',
	'v20-default.365yg.com',
	'v21-default.365yg.com',
	'v22-default.365yg.com',
	'v23-default.365yg.com',
	'v24-default.365yg.com',
	'v25-default.365yg.com',
	'v26-default.365yg.com',
	// 抖音 / 今日头条（图集与封面）
	'p3-pc-sign.douyinpic.com',
	'p6-pc-sign.douyinpic.com',
	'p9-pc-sign.douyinpic.com',
	'p11-pc-sign.douyinpic.com',
	'p26-pc-sign.douyinpic.com',
	'p5-ex-gddgtc-sign.douyinpic.com',
	'p3-sign.douyinpic.com',
	'p6-sign.douyinpic.com',
	'p9-sign.douyinpic.com',
	'p11-sign.douyinpic.com',
	'p26-sign.douyinpic.com',
	'1aaapdvq9v7ro58h12qx6qr7pivqp7q6vyrtk5j3nnq.bdcgslb.com',
	// 小红书（视频、图集与封面）
	'sns-video-hw.xhscdn.com',
	'sns-video-al.xhscdn.com',
	'sns-video-bd.xhscdn.com',
	'sns-video-qc.xhscdn.com',
	'sns-video-v6.xhscdn.com',
	'sns-bak-v1.xhscdn.com',
	'sns-img-bd.xhscdn.com',
	'sns-webpic-qc.xhscdn.com',
	'sns-v14.rednotecdn.com',
	// 快手（视频、图集与封面）
	'txmov2.a.kwimgs.com',
	'tymov2.a.kwimgs.com',
	'alimov2.a.kwimgs.com',
	'p1.a.yximgs.com',
	'p2.a.yximgs.com',
	'p3.a.yximgs.com',
	'p4.a.yximgs.com',
	'p5.a.yximgs.com',
	'p6.a.yximgs.com',
	'p7.a.yximgs.com',
	'p8.a.yximgs.com',
	'p9.a.yximgs.com',
	'p10.a.yximgs.com',
	'p11.a.yximgs.com',
	'p12.a.yximgs.com',
	'p23.a.yximgs.com'
]

const DIRECT_DOMAIN_SET = new Set(DIRECT_DOMAINS.map((d) => d.toLowerCase()))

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

function isDirectDomain(urlOrHost) {
	const h = extractHostname(urlOrHost)
	return Boolean(h && DIRECT_DOMAIN_SET.has(h))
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
		if (isAlwaysProxyHost(url, platform)) return false
		return isDirectDomain(url)
	})

	const firstUrl = videoInfo.project.url_list[0] || ''
	videoInfo.project.preview_use_proxy =
		videoInfo.project.type === 'video' &&
		isDirectMode &&
		Boolean(firstUrl && isAlwaysProxyHost(firstUrl, platform))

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
	DIRECT_DOMAINS,
	DEFAULT_MAX_DOWNLOAD_SIZE_MB,
	getDownloadConfig,
	extractHostname,
	isAllowedMediaHost,
	isAlwaysProxyHost,
	isDirectDomain,
	inferPlatformFromHost,
	inferMediaTypeFromUrl,
	attachDirectFlags
}
