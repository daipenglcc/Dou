const axios = require('axios')
const { resolveRedirectUrl } = require('../resolveRedirect')
const { isEdgeFetchEnabled, edgeFetchText, edgeResolveRedirectUrl } = require('../edgeFetch')
const { getDownloadConfig } = require('../directDomains')

const DESKTOP_HEADERS = {
	'User-Agent':
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
	Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
	'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
	'Sec-Ch-Ua': '"Not/A)Brand";v="8", "Chromium";v="126", "Google Chrome";v="126"',
	'Sec-Ch-Ua-Mobile': '?0',
	'Sec-Ch-Ua-Platform': '"macOS"',
	'Sec-Fetch-Dest': 'document',
	'Sec-Fetch-Mode': 'navigate',
	'Sec-Fetch-Site': 'none',
	'Upgrade-Insecure-Requests': '1'
}

const MOBILE_HEADERS = {
	'User-Agent':
		'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
	Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
	'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
}

// 小红书原生无水印视频/原图官方 CDN（固定子域名，实测微信 Referer 与 Web CORS 均放行）
// 实测阿里云 CDN 对 pre_post 无后缀原片规范返回 Content-Type: video/mp4（hw/bd/bak 可能透传 application/octet-stream 导致老版小程序相册保存失败），优先作为主力节点
const ORIGIN_VIDEO_CDN_HOSTS = [
	'sns-video-al.xhscdn.com',
	'sns-video-hw.xhscdn.com',
	'sns-video-bd.xhscdn.com',
	'sns-bak-v1.xhscdn.com'
]
const ORIGIN_IMAGE_CDN_HOST = 'sns-img-bd.xhscdn.com'

/**
 * 判断视频地址是否具备标准视频 MIME 或文件扩展名
 * （微信 wx.downloadFile 未传 filePath 时，若既无 .mp4 后缀又是 application/octet-stream，保存相册会校验失败）
 */
function hasValidVideoMimeOrExt(url, contentType) {
	const ct = String(contentType || '').toLowerCase()
	if (ct.startsWith('video/')) return true
	try {
		const pathname = new URL(url).pathname.toLowerCase()
		return /\.(mp4|mov|m4v|3gp)$/.test(pathname)
	} catch {
		return /\.(mp4|mov|m4v|3gp)(?:[?#]|$)/i.test(String(url || ''))
	}
}

/**
 * 并发探测备用 CDN 节点：首个命中标准 video/* MIME 或视频扩展名的节点立即胜出，
 * 全部非标准 MIME 时回退首个可用的原片结果
 */
function pickBestOriginCandidate(promises, initialFallback = null) {
	return new Promise((resolve) => {
		let fallback = initialFallback
		let remaining = promises.length
		let settled = false

		if (remaining === 0) {
			resolve(fallback)
			return
		}

		for (const p of promises) {
			Promise.resolve(p)
				.then((res) => {
					if (settled || !res) return
					if (res.hasVideoType) {
						settled = true
						resolve(res)
						return
					}
					if (!fallback) fallback = res
				})
				.catch(() => {})
				.finally(() => {
					remaining -= 1
					if (!settled && remaining === 0) {
						settled = true
						resolve(fallback)
					}
				})
		}
	})
}

/**
 * 解析小红书计数字符串（支持 "3,607"、"32.1K"、"1.2万" 等格式）
 */
function parseCount(val) {
	if (typeof val === 'number') return Number.isFinite(val) ? val : 0
	if (!val) return 0
	const str = String(val).replace(/,/g, '').trim()
	if (/万$/.test(str)) {
		return Math.round(parseFloat(str) * 10000) || 0
	}
	if (/[kK]$/.test(str)) {
		return Math.round(parseFloat(str) * 1000) || 0
	}
	return parseInt(str, 10) || 0
}

/**
 * 识别小红书带水印转码流（MINI_APP_259，含作者名与小红书 Logo 水印），降级为最后兜底
 */
function isWatermarkedStream(item) {
	if (!item) return false
	const desc = String(item.streamDesc || '')
	const url = String(item.masterUrl || item.backupUrls?.[0] || item.backupUrl?.[0] || '')
	return (
		Number(item.streamType) === 259 ||
		/MINI_APP_259/i.test(desc) ||
		/_259\.mp4(?:[?#]|$)/i.test(url)
	)
}

/**
 * 提取转码流条目中的 HTTPS 地址与字节数
 */
function normalizeStreamCandidate(item) {
	if (!item) return null
	const raw = item.masterUrl || item.backupUrls?.[0] || item.backupUrl?.[0] || ''
	if (!raw) return null
	const size = typeof item.size === 'number' && item.size > 0 ? item.size : null
	return {
		url: String(raw).replace(/^http:/, 'https:'),
		size,
		watermarked: isWatermarkedStream(item)
	}
}

/**
 * 从小红书图片对象中提取原始 fileId（用于拼装完全无水印原图链接，绕过 rednote/小红书 水印样式后缀）
 */
function extractImageFileId(img) {
	if (!img || typeof img !== 'object') return ''
	const directId = String(img.fileId || img.traceId || '')
		.trim()
		.replace(/^\/+/, '')
	if (directId) return directId

	const rawUrl = img.urlDefault || img.url || img.urlPre || img.infoList?.[0]?.url || ''
	if (!rawUrl) return ''
	try {
		const pathname = new URL(rawUrl).pathname.replace(/^\/+/, '').split('!')[0]
		return pathname.replace(/^\d{12}\/[0-9a-f]{16,}\//i, '')
	} catch {
		return ''
	}
}

/**
 * 优先构造小红书无水印原图 URL，失败或缺失 fileId 时回退原始链接
 */
function buildWatermarkFreeImageUrl(img) {
	const fileId = extractImageFileId(img)
	if (fileId) {
		return `https://${ORIGIN_IMAGE_CDN_HOST}/${fileId}?imageView2/2/w/0/format/jpg`
	}
	const fallback = img?.urlDefault || img?.urlPre || img?.url || img?.infoList?.[0]?.url || ''
	return fallback ? fallback.replace(/^http:/, 'https:') : ''
}

/**
 * 小红书平台解析器
 */
class XiaohongshuParser {
	/**
	 * 解析小红书分享链接
	 * @param {string} shareUrl - 小红书分享链接或包含链接的文本
	 * @returns {Object} 小红书内容信息
	 */
	async parseUrl(shareUrl) {
		console.log('开始解析小红书链接:', shareUrl)

		// 1. 从输入文本中提取链接；若为 xhslink 短链则先轻量展开 302 Location（解决 Vercel AWS IP 访问 xhslink.cn 静默丢包超时问题）
		const urls = shareUrl.match(/(https?:\/\/[a-zA-Z0-9\-._~:/?#@!$&'()*+,;=%]+)/g)
		const rawUrl = urls && urls.length > 0 ? urls[0] : shareUrl
		const targetUrl = await this.resolveShortUrl(rawUrl)

		// 2. 四级多 IP 兜底策略（Mobile H5 优先：包含无水印 originVideoKey 与 h265 无水印流，且 Vercel 香港节点可直连穿透）
		const useEdge = isEdgeFetchEnabled()
		const strategies = [
			{
				name: 'Mobile',
				headers: MOBILE_HEADERS,
				viaEdge: false,
				timeoutMs: 8000
			},
			{
				name: 'Desktop',
				headers: DESKTOP_HEADERS,
				viaEdge: false,
				timeoutMs: 8000
			},
			...(useEdge
				? [
						{
							name: 'Edge-Mobile',
							headers: MOBILE_HEADERS,
							viaEdge: true,
							timeoutMs: 8000
						},
						{
							name: 'Edge-Desktop',
							headers: DESKTOP_HEADERS,
							viaEdge: true,
							timeoutMs: 8000
						}
					]
				: [])
		]

		let lastError = null
		for (const strategy of strategies) {
			try {
				const result = await this.fetchAndParse(
					targetUrl,
					strategy.headers,
					strategy.name,
					{
						viaEdge: strategy.viaEdge,
						timeoutMs: strategy.timeoutMs
					}
				)
				if (result) return result
			} catch (err) {
				if (err.isUserFacing) throw err
				lastError = err
				console.warn(`[XiaohongshuParser] ${strategy.name} 策略失败:`, err.message)
			}
		}

		throw lastError || new Error('无法从小红书页面中提取有效数据')
	}

	/**
	 * 轻量展开小红书短链（xhslink.cn / xhslink.com），支持双出口 IP 兜底
	 */
	async resolveShortUrl(rawUrl) {
		if (!/xhslink\./i.test(rawUrl)) return rawUrl

		const headers = { 'User-Agent': MOBILE_HEADERS['User-Agent'] }
		const isExpanded = (url) => Boolean(url && !/xhslink\./i.test(url))
		const useEdge = isEdgeFetchEnabled()
		const resolvers = [
			() => resolveRedirectUrl(rawUrl, headers, 2, isExpanded),
			...(useEdge
				? [
						() =>
							edgeResolveRedirectUrl(rawUrl, {
								headers,
								timeoutMs: 5000,
								maxHops: 2,
								stopWhen: isExpanded
							})
					]
				: [])
		]

		for (const resolve of resolvers) {
			const expanded = await resolve()
			if (expanded && expanded !== rawUrl && !/xhslink\./i.test(expanded)) {
				console.log('[XiaohongshuParser] 短链展开成功:', expanded)
				return expanded
			}
		}

		return rawUrl
	}

	/**
	 * 优先探测主力固定直连域名 sns-video-al.xhscdn.com（规范返回 video/mp4 且直连稳定），
	 * 主力不可达或返回 application/octet-stream 无后缀原片时，并发竞速 hw / bd / bak-v1 优先寻找 video/* 节点兜底
	 */
	async probeOriginVideoUrl(originVideoKey) {
		const cleanKey = String(originVideoKey || '')
			.trim()
			.replace(/^\/+/, '')
		if (!cleanKey) return null

		const probeHost = async (host, timeout = 4500) => {
			const candidateUrl = `https://${host}/${cleanKey}`
			const resp = await axios.head(candidateUrl, {
				headers: { 'User-Agent': MOBILE_HEADERS['User-Agent'] },
				timeout,
				validateStatus: () => true
			})
			const ct = String(resp.headers['content-type'] || '').toLowerCase()
			if (resp.status >= 200 && resp.status < 300 && !ct.includes('text/html')) {
				const len = resp.headers['content-length']
					? parseInt(resp.headers['content-length'], 10)
					: null
				return {
					url: candidateUrl,
					size: Number.isFinite(len) && len > 0 ? len : null,
					contentType: ct,
					hasVideoType: hasValidVideoMimeOrExt(candidateUrl, ct)
				}
			}
			throw new Error(`HTTP ${resp.status}`)
		}

		const [primaryHost, ...backupHosts] = ORIGIN_VIDEO_CDN_HOSTS
		let primaryFallback = null
		try {
			const primaryRes = await probeHost(primaryHost, 2500)
			if (primaryRes.hasVideoType) return primaryRes
			primaryFallback = primaryRes
		} catch {
			// 主力域名偶发不可达，并发竞速其余官方 CDN 兜底
		}

		return pickBestOriginCandidate(
			backupHosts.map((host) => probeHost(host, 4500)),
			primaryFallback
		)
	}

	/**
	 * 四级无水印视频地址优选链：
	 * 1. consumer.originVideoKey 原生无水印原画 MP4（超限或全节点均缺少 video/* 与扩展名时自动优先改选合规无水印转码流）
	 * 2. 无水印 H.264 转码流（排除 MINI_APP_259 带水印流，如 Desktop _258.mp4）
	 * 3. 无水印 H.265 / AV1 转码流（如 Mobile MP4_WEB_537_h5 / X265_MP4_WEB_520_h5）
	 * 4. 兜底流（保留原有 MINI_APP_259 / video.url，保证永不解析失败）
	 */
	async resolveBestVideoUrl(videoObj) {
		const mediaStream = videoObj?.media?.stream || {}
		const h264Candidates = (mediaStream.h264 || [])
			.map(normalizeStreamCandidate)
			.filter(Boolean)
		const otherCandidates = [...(mediaStream.h265 || []), ...(mediaStream.av1 || [])]
			.map(normalizeStreamCandidate)
			.filter(Boolean)

		const cleanH264 = h264Candidates.filter((c) => !c.watermarked)
		const cleanOther = otherCandidates.filter((c) => !c.watermarked)
		const fallbackList = [
			...h264Candidates.filter((c) => c.watermarked),
			...otherCandidates.filter((c) => c.watermarked)
		]
		if (videoObj?.url) {
			fallbackList.push({
				url: String(videoObj.url).replace(/^http:/, 'https:'),
				size: null,
				watermarked: true
			})
		}

		const { maxDownloadSizeBytes } = getDownloadConfig()
		const withinLimit = (item) =>
			!maxDownloadSizeBytes || !item.size || item.size <= maxDownloadSizeBytes

		// 策略 1：优先获取 originVideoKey 原生完全无水印直链
		const originKey = videoObj?.consumer?.originVideoKey
		let oversizedOrigin = null
		let missingMimeOrigin = null
		if (originKey) {
			const originRes = await this.probeOriginVideoUrl(originKey)
			if (originRes) {
				if (withinLimit(originRes) && originRes.hasVideoType) {
					console.log(
						'[XiaohongshuParser] 命中原生无水印视频 originVideoKey:',
						originRes.url
					)
					return originRes
				}
				if (!withinLimit(originRes)) {
					console.log(
						`[XiaohongshuParser] originVideoKey 原片体积过大 (${originRes.size}B > ${maxDownloadSizeBytes}B)，优先改选合规体积的无水印转码流`
					)
					oversizedOrigin = originRes
				} else {
					console.log(
						`[XiaohongshuParser] originVideoKey 全节点均缺少标准视频 MIME/后缀 (${originRes.contentType || 'unknown'})，优先改选带 .mp4 的无水印转码流`
					)
					missingMimeOrigin = originRes
				}
			}
		}

		const isPreferredTranscode = (item) =>
			withinLimit(item) && (!missingMimeOrigin || hasValidVideoMimeOrExt(item.url))

		// 策略 2：无水印 H.264 转码流（优先合规体积；若已有原片待回退，仅在转码流合规且满足后缀要求时替换）
		const bestCleanH264 =
			cleanH264.find(isPreferredTranscode) ||
			(!missingMimeOrigin && !oversizedOrigin ? cleanH264[0] : null)
		if (bestCleanH264) {
			console.log('[XiaohongshuParser] 命中无水印 H.264 流:', bestCleanH264.url)
			return bestCleanH264
		}

		// 策略 3：无水印 H.265 / AV1 转码流（Mobile H5 如 537 / 520，实测无水印且体积小）
		const bestCleanOther =
			cleanOther.find(isPreferredTranscode) ||
			(!missingMimeOrigin && !oversizedOrigin ? cleanOther[0] : null)
		if (bestCleanOther) {
			console.log('[XiaohongshuParser] 命中无水印 H.265/AV1 流:', bestCleanOther.url)
			return bestCleanOther
		}

		// 若原片可用但之前因缺少视频 MIME 或超限被暂存且无更合适无水印流，仍优先返回无水印原片
		if (missingMimeOrigin) {
			return missingMimeOrigin
		}
		if (oversizedOrigin) {
			return oversizedOrigin
		}

		// 若无原片且无合规转码流，兜底使用超限无水印转码流（仍优于带水印流）
		const fallbackClean = cleanH264[0] || cleanOther[0]
		if (fallbackClean) {
			console.log('[XiaohongshuParser] 兜底使用无水印转码流:', fallbackClean.url)
			return fallbackClean
		}

		// 策略 4：最后兜底（保留原有 MINI_APP_259 等流，确保不解析失败）
		if (fallbackList.length > 0) {
			console.log('[XiaohongshuParser] 降级使用兜底视频流:', fallbackList[0].url)
			return fallbackList[0]
		}

		return null
	}

	/**
	 * 使用指定请求头抓取并解析小红书页面（支持源站直连与 Cloudflare 边缘中继双出口）
	 */
	async fetchAndParse(
		targetUrl,
		headers,
		strategyName,
		{ viaEdge = false, timeoutMs = 8000 } = {}
	) {
		let status = 0
		let html = ''
		let realUrl = targetUrl

		if (viaEdge) {
			const edgeResp = await edgeFetchText(targetUrl, { headers, timeoutMs })
			status = edgeResp.status
			html = edgeResp.data || ''
			realUrl = edgeResp.finalUrl || targetUrl
		} else {
			const pageResp = await axios.get(targetUrl, {
				headers,
				maxRedirects: 5,
				timeout: timeoutMs,
				validateStatus: () => true
			})
			status = pageResp.status
			html = typeof pageResp.data === 'string' ? pageResp.data : ''
			realUrl = pageResp.request?.res?.responseUrl || targetUrl
		}

		console.log(`[XiaohongshuParser] (${strategyName}) status=${status} realUrl=${realUrl}`)

		if (status >= 400) {
			throw new Error(`小红书请求被拦截 (HTTP ${status})`)
		}

		if (realUrl.includes('website-login/captcha') || html.includes('安全限制')) {
			throw new Error('小红书触发滑块/安全验证风控')
		}

		// 提取笔记 ID
		let noteId = null
		const noteIdMatch = realUrl.match(/\/(?:explore|discovery\/item|note)\/([a-zA-Z0-9_-]+)/)
		if (noteIdMatch) {
			noteId = noteIdMatch[1]
		} else if (realUrl.includes('redirectPath=')) {
			try {
				const redirectPath = decodeURIComponent(
					realUrl.split('redirectPath=')[1].split('&')[0]
				)
				const subMatch = redirectPath.match(
					/\/(?:explore|discovery\/item|note)\/([a-zA-Z0-9_-]+)/
				)
				if (subMatch) noteId = subMatch[1]
			} catch (e) {
				// ignore
			}
		}

		// 从 HTML 中提取 window.__INITIAL_STATE__ 或 window.__INITIAL_SSR_STATE__
		const scriptMatch =
			html.match(/window\.__INITIAL_STATE__\s*=\s*({.*?})\s*<\/script>/s) ||
			html.match(/window\.__INITIAL_SSR_STATE__\s*=\s*({.*?})\s*<\/script>/s)

		const isNotFound =
			realUrl.includes('/404') ||
			realUrl.includes('error_code=300031') ||
			html.includes('当前笔记暂时无法浏览')

		if (!scriptMatch) {
			if (isNotFound) {
				const err = new Error('抱歉，该小红书笔记不存在、已被作者下架删除或设为私密不可见~')
				err.isUserFacing = true
				throw err
			}
			throw new Error(`无法从小红书页面提取初始数据 (${strategyName}, len=${html.length})`)
		}

		// 解析 JSON 数据
		let jsonData
		try {
			const jsonStr = scriptMatch[1].replace(/undefined/g, 'null')
			jsonData = JSON.parse(jsonStr)
		} catch (parseError) {
			console.error('JSON解析失败:', parseError.message)
			throw new Error('小红书页面数据 JSON 解析失败')
		}

		// 兼容桌面端 (note.noteDetailMap) 与移动端 H5 (noteData.data.noteData)
		let noteData = null
		const noteDetailMap = jsonData.note?.noteDetailMap
		if (noteDetailMap) {
			if (!noteId) noteId = Object.keys(noteDetailMap)[0]
			if (!noteId && jsonData.note?.firstNoteId) noteId = jsonData.note.firstNoteId
			noteData = noteId ? noteDetailMap[noteId]?.note : null
			if (!noteData) {
				const firstKey = Object.keys(noteDetailMap)[0]
				noteData = noteDetailMap[firstKey]?.note
			}
		}
		if (!noteData && jsonData.noteData?.data?.noteData) {
			noteData = jsonData.noteData.data.noteData
			if (!noteId && noteData.noteId) noteId = noteData.noteId
		}

		if (!noteData) {
			if (isNotFound) {
				const err = new Error('抱歉，该小红书笔记不存在、已被作者下架删除或设为私密不可见~')
				err.isUserFacing = true
				throw err
			}
			throw new Error(`未找到该小红书笔记数据 (${strategyName})`)
		}

		console.log('获取到笔记数据标题:', noteData.title || noteData.desc)
		return this.parseNoteData(noteData, noteId || 'unknown')
	}

	/**
	 * 解析小红书笔记数据（优先提取完全无水印视频与原图，保留带水印流作为末级兜底）
	 * @param {Object} noteData - 笔记数据
	 * @param {string} noteId - 笔记ID
	 * @returns {Promise<Object>} 格式化的笔记信息
	 */
	async parseNoteData(noteData, noteId) {
		const title = noteData.title || noteData.desc || `xiaohongshu_${noteId}`
		const cleanTitle = title.replace(/[\\/:*?"<>|]/g, '_')

		// 判断内容类型
		const isVideo = noteData.type === 'video' || (noteData.video && noteData.video.media)

		let videoUrl = null
		let videoSize = null
		let coverImg = []
		let allImg = []

		if (isVideo && noteData.video) {
			const bestVideo = await this.resolveBestVideoUrl(noteData.video)
			if (bestVideo) {
				videoUrl = bestVideo.url
				videoSize = bestVideo.size
			}
			const firstImg = noteData.imageList?.[0]
			const cleanCover = firstImg
				? buildWatermarkFreeImageUrl(firstImg)
				: noteData.cover?.url
					? noteData.cover.url.replace(/^http:/, 'https:')
					: ''
			if (cleanCover) {
				coverImg = [cleanCover]
			}
		} else {
			// 图文类型：优先通过 fileId 拼装完全无水印原图，缺失时自动回退原始链接
			if (noteData.imageList && noteData.imageList.length > 0) {
				allImg = noteData.imageList
					.map((img) => buildWatermarkFreeImageUrl(img))
					.filter(Boolean)
			}
			if (allImg.length > 0) {
				coverImg = [allImg[0]]
			}
		}

		const urlList = isVideo ? (videoUrl ? [videoUrl] : []) : allImg
		if (urlList.length === 0) {
			throw new Error(`未能提取到小红书媒体资源地址 (noteId: ${noteId})`)
		}

		const userObj = noteData.user || {}
		const interact = noteData.interactInfo || {}

		return {
			// 作品信息
			project: {
				project_id: noteId,
				title: cleanTitle,
				desc: noteData.desc || '',
				type: isVideo ? 'video' : 'image',
				cover: coverImg.length > 0 ? coverImg[0] : '',
				url_list: urlList,
				...(isVideo && videoSize ? { size_list: [videoSize] } : {})
			},
			// 作者信息
			author: {
				author_id: userObj.userId || userObj.redId || '',
				nickname: userObj.nickname || userObj.nickName || '未知用户',
				avatar: (userObj.avatar || '')
					.replace(/^http:/, 'https:')
					.replace(/w\/\d+/, 'w/720')
			},
			// 统计信息
			statistics: {
				digg_count: parseCount(interact.likedCount),
				comment_count: parseCount(interact.commentCount),
				share_count: parseCount(interact.shareCount),
				collect_count: parseCount(interact.collectedCount)
			},
			platform: 'xiaohongshu'
		}
	}
}

module.exports = XiaohongshuParser
