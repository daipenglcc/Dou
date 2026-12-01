const axios = require('axios')
const Router = require('koa-router')
const PlatformProcessor = require('../utils/platformProcessor')
const path = require('path')
const { getPool, getDB } = require('../utils/db')
const { backup } = require('../utils/backup')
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

// 微信小程序配置
const WX_APP_ID = 'wx5030420cb6d74ebf'
const WX_APP_SECRET = 'f01fd311245f8c13f1c065c95ad19528'

/**
 * 将 URL 包装为代理地址
 */
function wrapProxy(url, base) {
	if (!url) return url
	return `${base}${encodeURIComponent(url)}`
}

/**
 * 递归遍历对象中所有 url_list 和 cover 字段，包装为代理地址
 */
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

/**
 * POST /api/parse
 * 解析多平台分享链接接口
 * 支持抖音、小红书、快手、B站等平台的分享链接解析
 *
 * @route POST /api/parse
 * @param {Object} ctx.request.body - 请求体
 * @param {string} [ctx.request.body.shareLink] - 分享链接（与shareText二选一）
 * @param {string} [ctx.request.body.shareText] - 分享文本（与shareLink二选一）
 * @returns {Object} 解析结果
 * @returns {boolean} returns.success - 是否成功
 * @returns {Object} returns.data - 解析得到的视频/图集信息
 * @returns {string} returns.message - 成功消息
 * @returns {string} returns.timestamp - 时间戳
 */
/**
 * 通过 HEAD 请求获取文件大小
 */
async function getFileSize(url) {
	try {
		const response = await axios.head(url, {
			headers: {
				'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
			},
			timeout: 3 * 1000
		})
		const contentLength = response.headers['content-length']
		return contentLength ? parseInt(contentLength, 10) : null
	} catch (error) {
		console.error('获取文件大小失败:', url, error.message)
		return null
	}
}

router.post('/parse', async (ctx) => {
	const { shareLink, shareText, openid } = ctx.request.body

	if (!shareLink && !shareText) {
		ctx.status = 400
		ctx.body = {
			success: false,
			error: '请提供 shareLink 或 shareText 参数'
		}
		return
	}

	const inputText = shareLink || shareText
	const processor = new PlatformProcessor()

	try {
		const videoInfo = await processor.parseShareUrl(inputText)

		// 并行执行：文件大小检测（若解析器已自带 size_list 则跳过 HEAD 请求）+ 数据库记录写入
		const hasKnownSize =
			Array.isArray(videoInfo.project?.size_list) &&
			videoInfo.project.size_list.some((s) => typeof s === 'number' && s > 0)

		const sizeTask = (async () => {
			if (!videoInfo.project?.url_list) return
			if (hasKnownSize) return
			if (videoInfo.project.type === 'video') {
				const sizes = await Promise.all(
					videoInfo.project.url_list.map((url) => getFileSize(url))
				)
				videoInfo.project.size_list = sizes
			} else {
				videoInfo.project.size_list = new Array(videoInfo.project.url_list.length).fill(
					null
				)
			}
		})()

		const dbTask = (async () => {
			if (!openid) return
			try {
				const pool = getPool()
				if (pool) {
					const title = videoInfo.project?.title || videoInfo.project?.desc || ''
					const platform = videoInfo.platform || 'unknown'
					const mediaType = videoInfo.project?.type || 'unknown'

					// 北京时间 (UTC+8)
					const now = new Date(Date.now() + 8 * 3600000)
						.toISOString()
						.slice(0, 19)
						.replace('T', ' ')
					await pool.query(
						'INSERT INTO parse_records (openid, platform, media_type, url, title, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
						[openid, platform, mediaType, inputText, title, now]
					)
				}
			} catch (dbError) {
				console.error('Failed to insert parse record:', dbError.message)
			}
		})()

		await Promise.all([sizeTask, dbTask])

		// 默认包装为本地代理，解决小程序等端的跨域/白名单限制
		// 传递 direct=1 则跳过包装，返回真实 CDN 地址，并由服务端计算每条资源的直连标记 direct_flags
		const isDirectMode =
			String(ctx.request.body.direct) === '1' || String(ctx.query.direct) === '1'
		attachDirectFlags(videoInfo, isDirectMode)
		if (!isDirectMode) {
			const proxyBase = `${ctx.origin}/api/proxyFile?url=`
			wrapUrlsWithProxy(videoInfo, proxyBase)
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

/**
 * GET /api/download-stream
 * 流式下载视频接口
 * 直接将远程视频流传客户端，实现边下载边传输
 *
 * @route GET /api/download-stream
 * @param {Object} ctx.query - 查询参数
 * @param {string} ctx.query.url - 视频下载链接（必需）
 * @param {string} [ctx.query.title] - 视频标题，用作文件名（可选，默认为'video'）
 * @returns {Stream} 视频文件流
 */
router.get('/download-stream', async (ctx) => {
	const { url, title, fallback, platform, reason, source } = ctx.query
	if (!url) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少视频 URL' }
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
			mediaType: 'video',
			source: isClientFallback ? source || 'client-fallback' : 'origin-proxy',
			reason:
				reason ||
				(isClientFallback
					? '客户端直连失败自动降级代理下载'
					: '视频下载进入源站代理流，且该域名尚未配置在 DIRECT_DOMAINS 中')
		}).catch(() => {})
	}

	try {
		const reqHeaders = {
			'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
		}
		if (/bilivideo\.|hdslb\.com|akamaized\.net/i.test(url)) {
			reqHeaders.Referer = 'https://www.bilibili.com/'
		}
		const response = await axios.get(url, {
			responseType: 'stream',
			headers: reqHeaders,
			timeout: 15 * 1000
		})

		const { maxDownloadSizeBytes, maxDownloadLimitMsg } = getDownloadConfig()
		const contentLength = response.headers['content-length']
		if (
			maxDownloadSizeBytes > 0 &&
			contentLength &&
			parseInt(contentLength, 10) > maxDownloadSizeBytes
		) {
			response.data.destroy()
			ctx.status = 400
			ctx.body = {
				success: false,
				error: maxDownloadLimitMsg
			}
			return
		}

		const { Transform } = require('stream')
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
			console.warn('[Download Stream Limit]', err.message)
		})

		ctx.set('Content-Type', 'application/octet-stream')
		ctx.set(
			'Content-Disposition',
			`attachment; filename="${encodeURIComponent(title || 'video')}.mp4"`
		)
		if (contentLength) {
			ctx.set('Content-Length', contentLength)
		}

		ctx.body = response.data.pipe(sizeLimitTransform)
	} catch (error) {
		console.error('Download stream error:', error.message)
		ctx.status = 400
		ctx.body = {
			success: false,
			error: error.message.includes('暂不支持直接下载保存')
				? error.message
				: '下载失败，远程资源无法访问'
		}
	}
})

/**
 * GET /api/proxyFile
 * 代理下载远程文件接口
 * 作为中间代理，下载远程文件并转发给客户端
 * 主要用于解决跨域问题和统一下载入口
 *
 * @route GET /api/proxyFile
 * @param {Object} ctx.query - 查询参数
 * @param {string} ctx.query.url - 远程文件链接（必需）
 * @returns {Stream} 文件流或错误信息
 */
router.get('/proxyFile', async (ctx) => {
	const { url, fallback, platform, mediaType, reason, source } = ctx.query

	if (!url) {
		ctx.status = 400
		ctx.body = { success: false, error: '请提供 url 参数' }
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
			mediaType: mediaType || 'unknown',
			source: isClientFallback ? source || 'client-fallback' : 'origin-proxy',
			reason:
				reason ||
				(isClientFallback
					? '客户端直连失败自动降级 proxyFile'
					: '资源访问进入源站 proxyFile，且该域名尚未配置在 DIRECT_DOMAINS 中')
		}).catch(() => {})
	}

	try {
		const reqHeaders = {
			'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
		}
		// 透传 Range 请求头，支持视频分片秒开与进度条拖动
		if (ctx.headers.range) {
			reqHeaders.Range = ctx.headers.range
		}
		// 针对 B 站 CDN 自动补充 Referer，避免 403
		if (/bilivideo\.|hdslb\.com|akamaized\.net/i.test(url)) {
			reqHeaders.Referer = 'https://www.bilibili.com/'
		}

		// 请求远程文件流
		const response = await axios.get(url, {
			responseType: 'stream',
			headers: reqHeaders,
			timeout: 15 * 1000, // 15 秒（仅限连接建立超时，不影响文件传输）
			validateStatus: (status) => status >= 200 && status < 400
		})

		const { maxDownloadSizeBytes, maxDownloadLimitMsg } = getDownloadConfig()
		const contentLength = response.headers['content-length']
		if (
			maxDownloadSizeBytes > 0 &&
			contentLength &&
			parseInt(contentLength, 10) > maxDownloadSizeBytes
		) {
			response.data.destroy()
			ctx.status = 400
			ctx.body = {
				success: false,
				error: maxDownloadLimitMsg
			}
			return
		}

		const { Transform } = require('stream')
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
			console.warn('[Proxy File Limit]', err.message)
		})

		// 获取文件名
		const fileName = path.basename(url.split('?')[0]) || 'file'

		// 透传 206 Partial Content 及分片响应头
		ctx.status = response.status === 206 ? 206 : 200
		ctx.set('Accept-Ranges', response.headers['accept-ranges'] || 'bytes')
		if (response.headers['content-range']) {
			ctx.set('Content-Range', response.headers['content-range'])
		}
		// 非分片请求设置下载文件名，分片播放请求不强制 attachment
		if (response.status !== 206) {
			ctx.set('Content-Disposition', `attachment; filename="${fileName}"`)
		}
		ctx.set('Content-Type', response.headers['content-type'] || 'application/octet-stream')

		// ⭐ 把 Content-Length 转发给前端
		if (contentLength) {
			ctx.set('Content-Length', contentLength)
		}

		// 返回带限制的数据流
		ctx.body = response.data.pipe(sizeLimitTransform)
	} catch (error) {
		console.error('Proxy file error:', error.message)
		ctx.status = 400
		ctx.body = {
			success: false,
			error: error.message.includes('暂不支持直接下载保存') ? error.message : '代理下载失败'
		}
	}
})

/**
 * GET /api/wechat/login
 * 微信小程序 code 转 openid
 *
 * @route GET /api/wechat/login
 * @param {Object} ctx.query - 查询参数
 * @param {string} ctx.query.code - 小程序登录时获取的 code
 */
router.get('/wechat/login', async (ctx) => {
	const { code } = ctx.query
	if (!code) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 code 参数' }
		return
	}

	try {
		const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${WX_APP_ID}&secret=${WX_APP_SECRET}&js_code=${code}&grant_type=authorization_code`
		const https = require('https')
		const response = await axios.get(url, {
			httpsAgent: new https.Agent({
				rejectUnauthorized: false
			})
		})
		const data = response.data

		if (data.errcode) {
			ctx.status = 400
			ctx.body = { success: false, error: data.errmsg }
		} else {
			ctx.body = {
				success: true,
				data: {
					openid: data.openid,
					session_key: data.session_key
				}
			}
		}
	} catch (error) {
		console.error('WeChat login error:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '获取 openid 失败' }
	}
})

/**
 * GET /api/records
 * 获取用户的解析记录
 *
 * @route GET /api/records
 * @param {Object} ctx.query - 查询参数
 * @param {string} ctx.query.openid - 用户的 openid
 */
router.get('/records', async (ctx) => {
	// 暂时放开限制，所有用户可查看全部解析记录（后期如需按 openid 限制可取消下方注释）
	// const { openid } = ctx.query
	// if (!openid) {
	// 	ctx.status = 400
	// 	ctx.body = { success: false, error: '缺少 openid 参数' }
	// 	return
	// }

	try {
		const pool = getPool()
		if (!pool) {
			ctx.status = 500
			ctx.body = { success: false, error: '数据库未连接' }
			return
		}

		const result = await pool.query('SELECT * FROM parse_records ORDER BY created_at DESC')
		const rows = (result.rows || []).map((row) => {
			const meta = getPlatformMeta(row.platform)
			return {
				...row,
				platform_name: meta.name,
				platform_icon: meta.icon
			}
		})

		// let rows
		// if (openid === 'obb9c16_q4N-aZ1mHu26hfvEp3Pk') {
		// 	const result = await pool.query('SELECT * FROM parse_records ORDER BY created_at DESC')
		// 	rows = result.rows
		// } else {
		// 	const result = await pool.query(
		// 		'SELECT * FROM parse_records WHERE openid = $1 ORDER BY created_at DESC',
		// 		[openid]
		// 	)
		// 	rows = result.rows
		// }

		ctx.body = {
			success: true,
			data: rows,
			message: '获取成功'
		}
	} catch (error) {
		console.error('Failed to get records:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '获取记录失败' }
	}
})

/**
 * POST /api/records
 * 写入解析历史记录（供 Cloudflare Worker 边缘解析成功后异步上报）
 */
router.post('/records', async (ctx) => {
	const { openid, platform, media_type, url, title } = ctx.request.body || {}
	if (!openid || !url) {
		ctx.status = 400
		ctx.body = { success: false, error: '缺少 openid 或 url 参数' }
		return
	}

	try {
		const pool = getPool()
		if (!pool) {
			ctx.status = 500
			ctx.body = { success: false, error: '数据库未连接' }
			return
		}

		// 北京时间 (UTC+8)
		const now = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
		await pool.query(
			'INSERT INTO parse_records (openid, platform, media_type, url, title, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
			[openid, platform || 'unknown', media_type || 'unknown', url, title || '', now]
		)
		ctx.body = { success: true }
	} catch (error) {
		console.error('Failed to insert parse record:', error.message)
		ctx.status = 500
		ctx.body = { success: false, error: '写入记录失败' }
	}
})

// 数据库查询页面
router.get('/db', async (ctx) => {
	ctx.type = 'html'
	ctx.body = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DB Query</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font: 14px/1.5 system-ui, sans-serif; background: #1a1a2e; color: #eee; padding: 20px; }
h2 { color: #e94560; margin-bottom: 12px; }
textarea { width: 100%; height: 80px; background: #16213e; color: #eee; border: 1px solid #0f3460; border-radius: 6px; padding: 10px; font: 14px monospace; resize: vertical; }
.btns { margin: 8px 0 16px; display: flex; gap: 10px; }
button { padding: 8px 18px; border: none; border-radius: 6px; cursor: pointer; font-size: 14px; }
.btn-run { background: #e94560; color: #fff; }
.btn-clear { background: #0f3460; color: #ccc; }
.btn-backup { background: #16213e; color: #e94560; }
.error { background: #522; color: #f99; padding: 10px; border-radius: 6px; margin-bottom: 12px; white-space: pre-wrap; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { background: #0f3460; padding: 8px 10px; text-align: left; position: sticky; top: 0; }
td { padding: 6px 10px; border-bottom: 1px solid #16213e; max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
tr:hover td { background: #16213e; }
.result-wrap { max-height: 70vh; overflow: auto; border: 1px solid #0f3460; border-radius: 6px; }
.info { color: #888; margin-bottom: 8px; }
a { color: #e94560; }
</style>
</head>
<body>
<h2>📊 douyin_app</h2>
<textarea id="sql" placeholder="SELECT * FROM parse_records ORDER BY id DESC LIMIT 20">SELECT * FROM parse_records ORDER BY id DESC LIMIT 20</textarea>
<div class="btns">
<button class="btn-run" onclick="run()">Run (Cmd/Ctrl+Enter)</button>
<button class="btn-clear" onclick="clearAll()">Clear</button>
<button class="btn-backup" onclick="sendBackup()">📧 备份</button>
</div>
<div id="info" class="info"></div>
<div id="error"></div>
<div class="result-wrap"><table id="result"></table></div>
<script>
const sqlEl = document.getElementById('sql')
const resultEl = document.getElementById('result')
const errorEl = document.getElementById('error')
const infoEl = document.getElementById('info')

sqlEl.addEventListener('keydown', e => { if ((e.metaKey||e.ctrlKey) && e.key==='Enter') run() })

async function run() {
  errorEl.textContent = ''
  infoEl.textContent = ''
  resultEl.innerHTML = ''
  const sql = sqlEl.value.trim()
  if (!sql) return
  try {
    const res = await fetch('/api/db/query', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({sql}) })
    const data = await res.json()
    if (data.error) { errorEl.textContent = data.error; return }
    if (!data.rows.length) { infoEl.textContent = '0 rows'; return }
    infoEl.textContent = data.rows.length + ' row(s)'
    let html = '<thead><tr>'
    data.columns.forEach(c => html += '<th>'+esc(c)+'</th>')
    html += '</tr></thead><tbody>'
    data.rows.forEach(row => {
      html += '<tr>'
      data.columns.forEach(c => { const v = row[c]; html += '<td title="'+esc(String(v??''))+'">'+esc(v===null?'NULL':String(v))+'</td>' })
      html += '</tr>'
    })
    html += '</tbody>'
    resultEl.innerHTML = html
  } catch(e) { errorEl.textContent = e.message }
}
function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;') }
function clearAll() { errorEl.textContent=''; infoEl.textContent=''; resultEl.innerHTML='' }
async function sendBackup() {
  infoEl.textContent='发送中...'
  try {
    const res = await fetch('/api/db/backup', { method:'POST' })
    const data = await res.json()
    if (data.error) { errorEl.textContent = data.error }
    else { infoEl.textContent = data.message }
  } catch(e) { errorEl.textContent = e.message }
}
</script>
</body>
</html>`
})

// 执行 SQL 查询
router.post('/db/query', async (ctx) => {
	const { sql } = ctx.request.body
	if (!sql) {
		ctx.body = { error: '缺少 sql 参数' }
		return
	}

	const db = getDB()
	if (!db) {
		ctx.body = { error: '数据库未连接' }
		return
	}

	try {
		// 只允许读操作
		const trimmed = sql.trim().toUpperCase()
		if (!trimmed.startsWith('SELECT') && !trimmed.startsWith('EXPLAIN')) {
			ctx.body = { error: '仅允许 SELECT / EXPLAIN 查询' }
			return
		}

		const result = await db.query(sql)
		const rows = result.rows
		const columns = rows.length > 0 ? Object.keys(rows[0]) : []
		ctx.body = { columns, rows }
	} catch (e) {
		ctx.body = { error: e.message }
	}
})

// 手动触发数据库备份
router.post('/db/backup', async (ctx) => {
	try {
		await backup()
		ctx.body = { success: true, message: '备份已发送' }
	} catch (e) {
		ctx.body = { error: e.message }
	}
})

// 获取各平台示例分享链接与小程序远程配置（支持按 platform / type 筛选，首页单次请求同时拿回）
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

// 获取客户端动态配置（包含下载大小限制、直连域名白名单与小程序远程配置）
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

// 获取已验证支持直连下载的精确 CDN 子域名白名单与下载配置（供小程序与运维配置参考）
router.get('/direct-domains', (ctx) => {
	ctx.body = {
		success: true,
		data: DIRECT_DOMAINS,
		httpsList: DIRECT_DOMAINS.map((h) => `https://${h}`),
		config: getDownloadConfig()
	}
})

// 上报降级为代理的媒体域名（记录并按 24h 冷却发邮件通知配置）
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
		ctx.body = {
			success: true,
			data: result
		}
	} catch (e) {
		console.error('Report proxy fallback error:', e.message)
		ctx.status = 500
		ctx.body = { success: false, error: '降级域名上报失败' }
	}
})

// 手动触发各平台解析自检（传 ?notify=1 时同步发送邮件报告）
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
