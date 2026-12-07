const axios = require('axios')
const https = require('https')
const path = require('path')
const { Transform } = require('stream')
const Router = require('koa-router')
const PlatformProcessor = require('../utils/platformProcessor')
const { query: dbQuery } = require('../utils/db')
const {
	runHealthCheck,
	runHealthCheckAndNotify,
	reportProxyFallbackDomain
} = require('../utils/healthCheck')
const { EXAMPLE_LINKS } = require('../utils/examples')
const { getMpConfig, getPlatformMeta } = require('../utils/mpConfig')
const {
	DIRECT_DOMAINS,
	getDownloadConfig,
	extractHostname,
	isAllowedMediaHost,
	isAlwaysProxyHost,
	isDirectDomain,
	attachDirectFlags
} = require('../utils/directDomains')

const router = new Router()

// 微信小程序配置（优先读取环境变量）
const WX_APP_ID = process.env.WX_APP_ID || 'wx5030420cb6d74ebf'
const WX_APP_SECRET = process.env.WX_APP_SECRET || 'f01fd311245f8c13f1c065c95ad19528'

function wrapProxy(url, base) {
	if (!url) return url
	return `${base}${encodeURIComponent(url)}`
}

function wrapUrlsWithProxy(data, base) {
	if (!data || typeof data !== 'object') return
	if (Array.isArray(data)) {
		data.forEach((item) => wrapUrlsWithProxy(item, base))
		return
	}
	for (const key of Object.keys(data)) {
		if (key === 'url_list' && Array.isArray(data[key])) {
			data[key] = data[key].map((u) => wrapProxy(u, base))
		} else if (key === 'cover' && typeof data[key] === 'string') {
			data[key] = wrapProxy(data[key], base)
		} else if (typeof data[key] === 'object') {
			wrapUrlsWithProxy(data[key], base)
		}
	}
}

function getBeijingTimestamp() {
	return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
}

async function getFileSize(url) {
	try {
		const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
		if (isAlwaysProxyHost(url)) {
			headers.Referer = 'https://www.bilibili.com/'
		}
		const response = await axios.head(url, {
			headers,
			timeout: 1500
		})
		const contentLength = response.headers['content-length']
		return contentLength ? parseInt(contentLength, 10) : null
	} catch (error) {
		console.error('获取文件大小失败:', url, error.message)
		return null
	}
}

/**
 * 统一流式代理处理（供 /api/proxyFile 与 /api/download-stream 共用，消除重复代码）
 */
async function handleMediaProxy(ctx, { asDownloadStream = false } = {}) {
	const { url, title, fallback, platform, mediaType, reason, source } = ctx.query
	if (!url) {
		ctx.status = 400
		ctx.body = { success: false, error: asDownloadStream ? '缺少视频 URL' : '请提供 url 参数' }
		return
	}

	const targetHost = extractHostname(url)
	const isClientFallback = String(fallback) === '1'
	if (
		targetHost &&
		isAllowedMediaHost(targetHost) &&
		!isAlwaysProxyHost(targetHost, platform) &&
		(isClientFallback || !isDirectDomain(targetHost))
	) {
		reportProxyFallbackDomain({
			host: targetHost,
			url,
			platform: platform || 'unknown',
			mediaType: mediaType || (asDownloadStream ? 'video' : 'unknown'),
			source: isClientFallback ? source || 'client-fallback' : 'origin-proxy',
			reason:
				reason ||
				(isClientFallback
					? '客户端直连失败自动降级代理'
					: `资源访问进入源站代理，且域名尚未配置在 DIRECT_DOMAINS 中`)
		}).catch(() => {})
	}

	try {
		const reqHeaders = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
		if (!asDownloadStream && ctx.headers.range) {
			reqHeaders.Range = ctx.headers.range
		}
		if (isAlwaysProxyHost(url, platform)) {
			reqHeaders.Referer = 'https://www.bilibili.com/'
		}

		const response = await axios.get(url, {
			responseType: 'stream',
			headers: reqHeaders,
			timeout: 15 * 1000,
			validateStatus: (status) => status >= 200 && status < 400
		})

		const { maxDownloadSizeBytes, maxDownloadLimitMsg } = getDownloadConfig()
		const contentLength = response.headers['content-length']
		if (
			maxDownloadSizeBytes > 0 &&
			response.status !== 206 &&
			contentLength &&
			parseInt(contentLength, 10) > maxDownloadSizeBytes
		) {
			response.data.destroy()
			ctx.status = 400
			ctx.body = { success: false, error: maxDownloadLimitMsg }
			return
		}

		let downloadedBytes = 0
		const sizeLimitTransform = new Transform({
			transform(chunk, encoding, callback) {
				downloadedBytes += chunk.length
				if (maxDownloadSizeBytes > 0 && downloadedBytes > maxDownloadSizeBytes) {
					response.data.destroy()
					callback(new Error(maxDownloadLimitMsg))
					return
				}
				callback(null, chunk)
			}
		})
		sizeLimitTransform.on('error', (err) => {
			console.warn('[Proxy Stream Limit]', err.message)
		})

		if (asDownloadStream) {
			ctx.set('Content-Type', 'application/octet-stream')
			ctx.set(
				'Content-Disposition',
				`attachment; filename="${encodeURIComponent(title || 'video')}.mp4"`
			)
		} else {
			const fileName = path.basename(url.split('?')[0]) || 'file'
			ctx.status = response.status === 206 ? 206 : 200
			ctx.set('Accept-Ranges', response.headers['accept-ranges'] || 'bytes')
			if (response.headers['content-range']) {
				ctx.set('Content-Range', response.headers['content-range'])
			}
			if (response.status !== 206) {
				ctx.set('Content-Disposition', `attachment; filename="${fileName}"`)
			}
			ctx.set('Content-Type', response.headers['content-type'] || 'application/octet-stream')
		}

		if (contentLength) {
			ctx.set('Content-Length', contentLength)
		}
		ctx.body = response.data.pipe(sizeLimitTransform)
	} catch (error) {
		console.error(
			asDownloadStream ? 'Download stream error:' : 'Proxy file error:',
			error.message
		)
		ctx.status = 400
		ctx.body = {
			success: false,
			error: error.message.includes('暂不支持直接下载保存')
				? error.message
				: asDownloadStream
					? '下载失败，远程资源无法访问'
					: '代理下载失败'
		}
	}
}

// POST /api/parse — 多平台链接解析（单一业务入口）
router.post('/parse', async (ctx) => {
	const { shareLink, shareText, openid } = ctx.request.body || {}
	if (!shareLink && !shareText) {
		ctx.status = 400
		ctx.body = { success: false, error: '请提供 shareLink 或 shareText 参数' }
		return
	}

	const inputText = shareLink || shareText
	const processor = new PlatformProcessor()

	try {
		const videoInfo = await processor.parseShareUrl(inputText)

		const hasKnownSize =
			Array.isArray(videoInfo.project?.size_list) &&
			videoInfo.project.size_list.some((s) => typeof s === 'number' && s > 0)

		const sizeTask = (async () => {
			if (!videoInfo.project?.url_list || hasKnownSize) return
			if (videoInfo.project.type === 'video') {
				videoInfo.project.size_list = await Promise.all(
					videoInfo.project.url_list.map((url) => getFileSize(url))
				)
			} else {
				videoInfo.project.size_list = new Array(videoInfo.project.url_list.length).fill(
					null
				)
			}
		})()

		const dbTask = (async () => {
			if (!openid) return
			try {
				const title = videoInfo.project?.title || videoInfo.project?.desc || ''
				const platform = videoInfo.platform || 'unknown'
				const mediaType = videoInfo.project?.type || 'unknown'
				const now = getBeijingTimestamp()
				await dbQuery(
					'INSERT INTO parse_records (openid, platform, media_type, url, title, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
					[openid, platform, mediaType, inputText, title, now]
				)
			} catch (dbError) {
				console.error('Failed to insert parse record:', dbError.message)
			}
		})()

		await Promise.all([sizeTask, dbTask])

		const isDirectMode =
			String(ctx.request.body.direct) === '1' || String(ctx.query.direct) === '1'
		attachDirectFlags(videoInfo, isDirectMode)
		if (!isDirectMode) {
			wrapUrlsWithProxy(videoInfo, `${ctx.origin}/api/proxyFile?url=`)
		}

		ctx.body = {
			success: true,
			data: videoInfo,
			config: getDownloadConfig(),
			message: '解析成功',
			timestamp: new Date().toISOString()
		}
	} catch (error) {
		ctx.status = 400
		ctx.body = {
			success: false,
			error: error.message,
			timestamp: new Date().toISOString()
		}
	}
})

// GET /api/download-stream — 流式下载视频（带下载文件名）
router.get('/download-stream', (ctx) => handleMediaProxy(ctx, { asDownloadStream: true }))

// GET /api/proxyFile — 代理转发远程文件（支持 Range 分片）
router.get('/proxyFile', (ctx) => handleMediaProxy(ctx, { asDownloadStream: false }))

// GET /api/wechat/login — 微信小程序 code 转 openid
router.get('/wechat/login', async (ctx) => {
	const { code } = ctx.query
	if (!code) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 code 参数' }
		return
	}

	try {
		const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${WX_APP_ID}&secret=${WX_APP_SECRET}&js_code=${code}&grant_type=authorization_code`
		const response = await axios.get(url, {
			httpsAgent: new https.Agent({ rejectUnauthorized: false })
		})
		const data = response.data

		if (data.errcode) {
			ctx.status = 400
			ctx.body = { success: false, error: data.errmsg }
		} else {
			ctx.body = {
				success: true,
				data: { openid: data.openid, session_key: data.session_key }
			}
		}
	} catch (error) {
		console.error('WeChat login error:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '获取 openid 失败' }
	}
})

// GET /api/records — 分页获取解析记录（默认每页 100 条，支持 ?page=1&pageSize=20 上拉分页）
router.get('/records', async (ctx) => {
	try {
		const DEFAULT_PAGE_SIZE = 100
		const MAX_PAGE_SIZE = 200
		const rawPage = parseInt(ctx.query.page, 10)
		const rawSize = parseInt(ctx.query.pageSize || ctx.query.limit, 10)
		const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1
		const pageSize =
			Number.isInteger(rawSize) && rawSize > 0
				? Math.min(rawSize, MAX_PAGE_SIZE)
				: DEFAULT_PAGE_SIZE
		const offset = (page - 1) * pageSize

		// parse_records.created_at 存的是北京时间墙钟 TIMESTAMP（无时区），直接格式化为带 +08:00 的 ISO-8601
		// 避免 pg 驱动在 Vercel(UTC) 下误按 UTC 解析并拼上 Z，导致客户端(+8)二次偏移快 8 小时
		// 多取 1 条用于准确判断 hasMore，避免全表 COUNT(*) 扫描开销；命中 idx_parse_records_created_id 索引
		const result = await dbQuery(
			`
			SELECT
				id,
				openid,
				platform,
				media_type,
				url,
				title,
				to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"') AS created_at
			FROM parse_records
			ORDER BY parse_records.created_at DESC, id DESC
			LIMIT $1 OFFSET $2
		`,
			[pageSize + 1, offset]
		)
		if (!result) {
			ctx.status = 500
			ctx.body = { success: false, error: '数据库未连接' }
			return
		}

		const rawRows = result.rows || []
		const hasMore = rawRows.length > pageSize
		const rows = rawRows.slice(0, pageSize).map((row) => {
			const meta = getPlatformMeta(row.platform)
			return {
				...row,
				platform_name: meta.name,
				platform_icon: meta.icon
			}
		})

		ctx.body = {
			success: true,
			data: rows,
			pagination: {
				page,
				pageSize,
				hasMore
			},
			message: '获取成功'
		}
	} catch (error) {
		console.error('Failed to get records:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '获取记录失败' }
	}
})

// POST /api/records — 写入解析历史记录（供 Worker 边缘缓存命中时异步上报）
router.post('/records', async (ctx) => {
	const { openid, platform, media_type, url, title } = ctx.request.body || {}
	if (!openid || !url) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 openid 或 url 参数' }
		return
	}

	try {
		const now = getBeijingTimestamp()
		const result = await dbQuery(
			'INSERT INTO parse_records (openid, platform, media_type, url, title, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
			[openid, platform || 'unknown', media_type || 'unknown', url, title || '', now]
		)
		if (!result) {
			ctx.status = 500
			ctx.body = { success: false, error: '数据库未连接' }
			return
		}
		ctx.body = { success: true }
	} catch (error) {
		console.error('Failed to insert parse record:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '写入记录失败' }
	}
})

// GET /api/examples — 示例链接与小程序远程配置（单次请求同时下发）
router.get('/examples', (ctx) => {
	const { platform, type } = ctx.query
	let list = EXAMPLE_LINKS
	if (platform) {
		list = list.filter((item) => item.platform === String(platform).toLowerCase())
	}
	if (type) {
		list = list.filter((item) => item.type === String(type).toLowerCase())
	}
	ctx.body = {
		success: true,
		data: list,
		mpConfig: getMpConfig()
	}
})

// GET /api/config — 查看当前动态配置（大小限制、直连白名单、小程序远程配置）
router.get('/config', (ctx) => {
	ctx.body = {
		success: true,
		data: {
			...getDownloadConfig(),
			directDomains: DIRECT_DOMAINS,
			mpConfig: getMpConfig()
		}
	}
})

// GET /api/direct-domains — 查看当前直连域名白名单
router.get('/direct-domains', (ctx) => {
	ctx.body = {
		success: true,
		data: DIRECT_DOMAINS,
		httpsList: DIRECT_DOMAINS.map((h) => `https://${h}`),
		config: getDownloadConfig()
	}
})

// POST /api/report-proxy-fallback — 接收代理降级域名上报（落库 + 24h 冷却邮件提醒）
router.post('/report-proxy-fallback', async (ctx) => {
	const { host, url, platform, mediaType, reason, source } = ctx.request.body || {}
	if (!host && !url) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 host 或 url 参数' }
		return
	}

	try {
		const result = await reportProxyFallbackDomain({
			host,
			url,
			platform,
			mediaType,
			reason,
			source
		})
		ctx.body = { success: true, data: result }
	} catch (e) {
		console.error('Report proxy fallback error:', e.message)
		ctx.status = 500
		ctx.body = { success: false, error: '降级域名上报失败' }
	}
})

// GET /api/health-check — 手动触发各平台解析自检（传 ?notify=1 同步发送邮件报告）
router.get('/health-check', async (ctx) => {
	try {
		const shouldNotify = String(ctx.query.notify) === '1'
		const report = shouldNotify ? await runHealthCheckAndNotify() : await runHealthCheck()
		ctx.body = {
			success: report.failed === 0,
			notified: shouldNotify,
			data: report
		}
	} catch (e) {
		ctx.status = 500
		ctx.body = { success: false, error: e.message }
	}
})

module.exports = router
