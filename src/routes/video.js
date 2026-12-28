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
const { recordParsedDomainsAsync, getDomainStatsReport } = require('../utils/domainStats')
const { getRecordsViewContext, formatRecordForViewer } = require('../utils/recordsPolicy')
const {
	DIRECT_DOMAINS,
	getDownloadConfig,
	extractHostname,
	isAllowedMediaHost,
	isAlwaysProxyHost,
	isNonDirectRelayHost,
	isDirectDomain,
	attachDirectFlags,
	refreshDirectDomainsFromOss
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

function normalizeClientSource(rawSource, openid = '', userAgent = '') {
	const normalized = String(rawSource || '')
		.trim()
		.toLowerCase()
	if (['mp', 'miniprogram', 'miniapp', 'wxmp'].includes(normalized)) return 'mp'
	if (['web', 'h5', 'pc', 'browser'].includes(normalized)) return 'web'
	if (
		String(userAgent || '')
			.toLowerCase()
			.includes('miniprogram')
	) {
		return 'mp'
	}
	const oid = String(openid || '').trim()
	if (oid.startsWith('web_')) return 'web'
	if (oid) return 'mp'
	return 'web'
}

function getClientSourceLabel(source) {
	if (source === 'mp') return '小程序'
	if (source === 'web') return '网页端'
	return ''
}

function insertParseRecord({
	openid,
	platform,
	mediaType,
	clientSource,
	url,
	title,
	authorName,
	authorId
}) {
	return dbQuery(
		'INSERT INTO parse_records (openid, platform, media_type, client_source, url, title, author_name, author_id, is_downloaded, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)',
		[
			openid,
			platform || 'unknown',
			mediaType || 'unknown',
			normalizeClientSource(clientSource, openid),
			url,
			title || '',
			String(authorName || '').trim(),
			String(authorId || '').trim(),
			getBeijingTimestamp()
		]
	)
}

async function markParseRecordDownloaded({ recordId, openid, url }) {
	const now = getBeijingTimestamp()
	const idNum = Number(recordId)
	const safeOpenid = String(openid || '').trim()
	if (Number.isInteger(idNum) && idNum > 0) {
		if (safeOpenid) {
			const res = await dbQuery(
				'UPDATE parse_records SET is_downloaded = 1, downloaded_at = ? WHERE id = ? AND openid = ?',
				[now, idNum, safeOpenid]
			)
			if (res && res.changes > 0) return { updated: true, recordId: idNum }
		}
		const res = await dbQuery(
			'UPDATE parse_records SET is_downloaded = 1, downloaded_at = ? WHERE id = ?',
			[now, idNum]
		)
		return { updated: Boolean(res && res.changes > 0), recordId: idNum }
	}
	if (safeOpenid && url) {
		const res = await dbQuery(
			`
			UPDATE parse_records
			SET is_downloaded = 1, downloaded_at = ?
			WHERE id = (
				SELECT id FROM parse_records
				WHERE openid = ? AND url = ?
				ORDER BY created_at DESC, id DESC
				LIMIT 1
			)
		`,
			[now, safeOpenid, String(url)]
		)
		return { updated: Boolean(res && res.changes > 0), recordId: null }
	}
	return { updated: false, recordId: null }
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
		!isNonDirectRelayHost(targetHost) &&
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
			const safeBase =
				String(title || 'video')
					.replace(/[\r\n"\\]+/g, ' ')
					.trim()
					.slice(0, 120) || 'video'
			const encodedName = encodeURIComponent(`${safeBase}.mp4`)
			ctx.set('Content-Type', 'application/octet-stream')
			ctx.set(
				'Content-Disposition',
				`attachment; filename="${encodedName}"; filename*=UTF-8''${encodedName}`
			)
		} else {
			let fileName = 'file'
			try {
				fileName = path.basename(new URL(url).pathname) || 'file'
			} catch {
				fileName = path.basename(String(url).split(/[?#]/)[0]) || 'file'
			}
			const upstreamCt = String(response.headers['content-type'] || '').trim()
			const isGenericCt = !upstreamCt || /^application\/octet-stream\b/i.test(upstreamCt)
			const normalizedCt =
				mediaType === 'video' && isGenericCt
					? 'video/mp4'
					: upstreamCt || 'application/octet-stream'
			if (mediaType === 'video' && !/\.(mp4|mov|m4v|3gp)$/i.test(fileName)) {
				fileName = `${fileName}.mp4`
			}
			ctx.status = response.status === 206 ? 206 : 200
			ctx.set('Accept-Ranges', response.headers['accept-ranges'] || 'bytes')
			if (response.headers['content-range']) {
				ctx.set('Content-Range', response.headers['content-range'])
			}
			if (response.status !== 206) {
				ctx.set('Content-Disposition', `attachment; filename="${fileName}"`)
			}
			ctx.set('Content-Type', normalizedCt)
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

// 进程内解析缓存（5 分钟 TTL，最多保留 200 条，仅服务自有常驻 Node 进程）
const PARSE_CACHE_TTL_MS = 5 * 60 * 1000
const PARSE_CACHE_MAX_SIZE = 200
const parseCache = new Map()

function buildParseCacheKey(inputText, isDirectMode) {
	const urlMatch = String(inputText).match(/(https?:\/\/[a-zA-Z0-9\-._~:/?#@!$&'()*+,;=%]+)/)
	if (!urlMatch) return null
	return `${isDirectMode ? '1' : '0'}:${urlMatch[1]}`
}

function getParseCache(key) {
	if (!key) return null
	const entry = parseCache.get(key)
	if (!entry) return null
	if (Date.now() > entry.expiresAt) {
		parseCache.delete(key)
		return null
	}
	return entry.payload
}

function setParseCache(key, payload) {
	if (!key) return
	if (parseCache.size >= PARSE_CACHE_MAX_SIZE) {
		const oldestKey = parseCache.keys().next().value
		if (oldestKey) parseCache.delete(oldestKey)
	}
	parseCache.set(key, { payload, expiresAt: Date.now() + PARSE_CACHE_TTL_MS })
}

async function recordParseAndGetId({
	openid,
	platform,
	mediaType,
	clientSource,
	url,
	title,
	authorName,
	authorId
}) {
	if (!openid) return null
	try {
		const result = await insertParseRecord({
			openid,
			platform,
			mediaType,
			clientSource,
			url,
			title,
			authorName,
			authorId
		})
		return result && result.lastInsertRowid ? Number(result.lastInsertRowid) : null
	} catch (dbError) {
		console.error('Failed to insert parse record:', dbError.message)
		return null
	}
}

// POST /api/parse — 多平台链接解析（单一业务入口，自带 5 分钟内存缓存 + 异步写库）
router.post('/parse', async (ctx) => {
	const body = ctx.request.body || {}
	const { shareLink, shareText, openid } = body
	if (!shareLink && !shareText) {
		ctx.status = 400
		ctx.body = { success: false, error: '请提供 shareLink 或 shareText 参数' }
		return
	}

	const inputText = shareLink || shareText
	const clientSource = normalizeClientSource(
		body.source || body.clientSource || body.client_source || ctx.query.source,
		openid,
		ctx.get('user-agent')
	)
	const isDirectMode = String(body.direct) === '1' || String(ctx.query.direct) === '1'
	const noCache = String(body.nocache) === '1' || String(ctx.query.nocache) === '1'
	const skipStats = String(body.skipStats) === '1' || String(ctx.query.skipStats) === '1'
	const cacheKey = buildParseCacheKey(inputText, isDirectMode)

	if (!noCache && cacheKey) {
		const cached = getParseCache(cacheKey)
		if (cached) {
			// 命中缓存时按当前最新 DIRECT_DOMAINS 实时重算直连标记，避免 OSS 热刷新后短时间内仍下发旧标记
			if (cached.data) {
				attachDirectFlags(cached.data, isDirectMode)
			}
			cached.config = getDownloadConfig()
			const recordId = await recordParseAndGetId({
				openid,
				platform: cached.data?.platform,
				mediaType: cached.data?.project?.type,
				clientSource,
				url: inputText,
				title: cached.data?.project?.title || cached.data?.project?.desc,
				authorName: cached.data?.author?.nickname,
				authorId: cached.data?.author?.author_id
			})
			if (!skipStats) {
				recordParsedDomainsAsync(cached.data)
			}
			ctx.set('X-Cache', 'HIT')
			ctx.body = recordId ? { ...cached, record_id: recordId } : cached
			return
		}
	}

	const processor = new PlatformProcessor()

	try {
		const videoInfo = await processor.parseShareUrl(inputText)

		const hasKnownSize =
			Array.isArray(videoInfo.project?.size_list) &&
			videoInfo.project.size_list.some((s) => typeof s === 'number' && s > 0)

		if (videoInfo.project?.url_list && !hasKnownSize) {
			if (videoInfo.project.type === 'video') {
				videoInfo.project.size_list = await Promise.all(
					videoInfo.project.url_list.map((url) => getFileSize(url))
				)
			} else {
				videoInfo.project.size_list = new Array(videoInfo.project.url_list.length).fill(
					null
				)
			}
		}

		attachDirectFlags(videoInfo, isDirectMode)
		if (!isDirectMode) {
			wrapUrlsWithProxy(videoInfo, `${ctx.origin}/api/proxyFile?url=`)
		}

		const recordId = await recordParseAndGetId({
			openid,
			platform: videoInfo.platform,
			mediaType: videoInfo.project?.type,
			clientSource,
			url: inputText,
			title: videoInfo.project?.title || videoInfo.project?.desc,
			authorName: videoInfo.author?.nickname,
			authorId: videoInfo.author?.author_id
		})
		if (!skipStats) {
			recordParsedDomainsAsync(videoInfo)
		}

		const payload = {
			success: true,
			data: videoInfo,
			config: getDownloadConfig(),
			message: '解析成功',
			timestamp: new Date().toISOString()
		}

		if (!noCache && cacheKey) {
			setParseCache(cacheKey, payload)
		}

		ctx.set('X-Cache', 'MISS')
		ctx.body = recordId ? { ...payload, record_id: recordId } : payload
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

// GET /api/records — 分页获取解析记录（默认普通用户仅看自己，特权 OpenID 看全部；所有标识由后端开关驱动）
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

		const viewCtx = getRecordsViewContext(ctx.query.openid)
		// 非全量视角下未携带 openid 时直接返回空列表，严禁泄漏他人记录
		if (!viewCtx.canViewAll && !viewCtx.openid) {
			ctx.body = {
				success: true,
				data: [],
				pagination: {
					page,
					pageSize,
					hasMore: false
				},
				message: '获取成功'
			}
			return
		}

		// parse_records.created_at 存的是北京时间字符串（YYYY-MM-DD HH:MM:SS），格式化为带 +08:00 的 ISO-8601
		// 多取 1 条用于准确判断 hasMore；全量命中 idx_parse_records_created_id，单用户命中 idx_parse_records_openid_created_id
		const whereClause = viewCtx.canViewAll ? '' : 'WHERE openid = ?'
		const queryParams = viewCtx.canViewAll
			? [pageSize + 1, offset]
			: [viewCtx.openid, pageSize + 1, offset]
		const result = await dbQuery(
			`
			SELECT
				id,
				openid,
				platform,
				media_type,
				client_source,
				url,
				title,
				author_name,
				author_id,
				is_downloaded,
				CASE
					WHEN downloaded_at IS NOT NULL AND downloaded_at != ''
					THEN replace(downloaded_at, ' ', 'T') || '+08:00'
					ELSE NULL
				END AS downloaded_at,
				replace(created_at, ' ', 'T') || '+08:00' AS created_at
			FROM parse_records
			${whereClause}
			ORDER BY parse_records.created_at DESC, id DESC
			LIMIT ? OFFSET ?
		`,
			queryParams
		)
		if (!result) {
			ctx.status = 500
			ctx.body = { success: false, error: '数据库未连接' }
			return
		}

		const rawRows = result.rows || []
		const hasMore = rawRows.length > pageSize
		const rows = rawRows.slice(0, pageSize).map((row) => {
			const platformMeta = getPlatformMeta(row.platform)
			const clientSource = normalizeClientSource(row.client_source, row.openid)
			return formatRecordForViewer(row, viewCtx, {
				platformMeta,
				clientSource,
				clientSourceName: getClientSourceLabel(clientSource)
			})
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
	const body = ctx.request.body || {}
	const { openid, platform, media_type, url, title, author_name, author_id } = body
	if (!openid || !url) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 openid 或 url 参数' }
		return
	}

	try {
		const result = await insertParseRecord({
			openid,
			platform,
			mediaType: media_type,
			clientSource: body.source || body.client_source || body.clientSource,
			url,
			title,
			authorName: author_name || body.authorName,
			authorId: author_id || body.authorId
		})
		if (!result) {
			ctx.status = 500
			ctx.body = { success: false, error: '数据库未连接' }
			return
		}
		ctx.body = {
			success: true,
			record_id: result.lastInsertRowid ? Number(result.lastInsertRowid) : null
		}
	} catch (error) {
		console.error('Failed to insert parse record:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '写入记录失败' }
	}
})

// POST /api/records/downloaded — 标记对应解析记录已完成下载保存
router.post('/records/downloaded', async (ctx) => {
	const body = ctx.request.body || {}
	const recordId = body.record_id || body.recordId
	const openid = body.openid
	const url = body.url
	if (!recordId && (!openid || !url)) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 record_id 或 openid/url 参数' }
		return
	}

	try {
		const result = await markParseRecordDownloaded({ recordId, openid, url })
		ctx.body = { success: true, data: result }
	} catch (error) {
		console.error('Failed to mark record downloaded:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '更新下载状态失败' }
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

// GET /api/domain-stats — 域名碰撞频率、规律聚合与未使用域名分析
router.get('/domain-stats', async (ctx) => {
	try {
		const report = await getDomainStatsReport()
		ctx.body = {
			success: true,
			data: report
		}
	} catch (e) {
		console.error('Get domain stats error:', e.message)
		ctx.status = 500
		ctx.body = { success: false, error: '获取域名统计失败' }
	}
})

// GET /api/direct-domains — 查看当前直连域名白名单（支持 ?refresh=1 立即从 OSS 热刷新）
router.get('/direct-domains', async (ctx) => {
	let refreshResult = null
	if (String(ctx.query.refresh) === '1') {
		refreshResult = await refreshDirectDomainsFromOss({ force: true })
	}
	ctx.body = {
		success: true,
		data: DIRECT_DOMAINS,
		httpsList: DIRECT_DOMAINS.map((h) => `https://${h}`),
		config: getDownloadConfig(),
		...(refreshResult ? { refresh: refreshResult } : {})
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
