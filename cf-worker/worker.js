/**
 * Cloudflare Worker — 极简流式代理 + 边缘缓存透传网关
 *
 * 架构职责（所有解析器、示例、直连白名单、小程序远程配置均收口在主站 src/ 一处维护）：
 *   1. GET /api/proxyFile & /api/download-stream：无 4.5MB 限制的高速流式代理（B 站 + 降级兜底）
 *   2. POST /api/parse、GET /api/examples、GET /api/records（第 1 页）：边缘缓存 + 异步预热 + 透传回源香港主站（douyin.vues.cn）
 *   3. 其他 /api/*：直接透明透传主站，免去双份代码同步维护
 */

const ORIGIN = 'https://douyin.vues.cn'

const DESKTOP_UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

// 允许代理的官方媒体 CDN 顶级域名后缀（仅防代理接口被第三方滥用，长期稳定无需频繁修改）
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

const BILIBILI_HOST_PATTERN = /bilivideo\.|hdslb\.com|akamaized\.net|bilibili\.com/i
const DEFAULT_MAX_DOWNLOAD_SIZE_MB = 100
const REPORTED_FALLBACK_KEYS = new Set()
const RECORDS_CACHE_TTL_SECONDS = 30
const RECORDS_WARMUP_COOLDOWN_MS = 60 * 1000
const ORIGIN_WARMUP_COOLDOWN_MS = 90 * 1000
const DEFAULT_RECORDS_PAGE_SIZE = 20
const CACHED_RECORDS_PAGE_SIZES = [20, 100]
let lastRecordsWarmupAt = 0
let lastOriginWarmupAt = 0

// 受限边缘抓取中继白名单（仅放行支持平台的网页/接口域名，供主站解析器在云主机 IP 遇风控时切换出口 IP 兜底）
const DEFAULT_EDGE_FETCH_TOKEN = 'dou-edge-fetch-v1'
const ALLOWED_FETCH_HOST_SUFFIXES = [
	'douyin.com',
	'iesdouyin.com',
	'xiaohongshu.com',
	'xhslink.cn',
	'rednote.com',
	'kuaishou.com',
	'bilibili.com',
	'b23.tv',
	'toutiao.com',
	'snssdk.com',
	'bytedanceapi.com'
]
const ALLOWED_FETCH_HEADER_NAMES = new Set([
	'user-agent',
	'accept',
	'accept-language',
	'referer',
	'cookie',
	'sec-ch-ua',
	'sec-ch-ua-mobile',
	'sec-ch-ua-platform',
	'sec-fetch-dest',
	'sec-fetch-mode',
	'sec-fetch-site',
	'upgrade-insecure-requests'
])

function isAllowedFetchHost(hostname) {
	const h = (hostname || '').toLowerCase()
	return ALLOWED_FETCH_HOST_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))
}

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
	'Access-Control-Allow-Headers': 'Range, Content-Type'
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			...CORS_HEADERS,
			...extraHeaders
		}
	})
}

function isAllowedHost(hostname) {
	const h = (hostname || '').toLowerCase()
	return ALLOWED_HOST_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))
}

function getMaxDownloadLimit(env) {
	let maxMB = DEFAULT_MAX_DOWNLOAD_SIZE_MB
	const envVal = env?.MAX_DOWNLOAD_SIZE_MB
	if (envVal !== undefined && envVal !== '') {
		const parsed = Number(envVal)
		if (!Number.isNaN(parsed) && parsed >= 0) maxMB = parsed
	}
	return {
		maxBytes: maxMB > 0 ? Math.round(maxMB * 1024 * 1024) : 0,
		limitMsg:
			maxMB > 0 ? `当前视频超过 ${maxMB}MB，受小程序平台规则限制，暂不支持直接下载保存。` : ''
	}
}

async function readRequestBody(request) {
	const ct = request.headers.get('content-type') || ''
	try {
		if (ct.includes('application/json')) return await request.json()
		if (ct.includes('application/x-www-form-urlencoded')) {
			return Object.fromEntries(new URLSearchParams(await request.text()).entries())
		}
		const text = await request.text()
		return text ? JSON.parse(text) : {}
	} catch {
		return {}
	}
}

function buildRecordsCacheKey(page, pageSize) {
	return new Request(`https://cache.dou.internal/records?page=${page}&pageSize=${pageSize}`, {
		method: 'GET'
	})
}

async function fetchAndCacheRecordsPage(edgeCache, page, pageSize) {
	const originResp = await fetch(`${ORIGIN}/api/records?page=${page}&pageSize=${pageSize}`, {
		method: 'GET',
		headers: { 'User-Agent': DESKTOP_UA }
	})
	const respText = await originResp.text()
	if (edgeCache && originResp.status === 200) {
		try {
			const parsed = JSON.parse(respText)
			if (parsed?.success && Array.isArray(parsed?.data)) {
				await edgeCache.put(
					buildRecordsCacheKey(page, pageSize),
					new Response(respText, {
						status: 200,
						headers: {
							'Content-Type': 'application/json; charset=utf-8',
							'Cache-Control': `public, max-age=${RECORDS_CACHE_TTL_SECONDS}`
						}
					})
				)
			}
		} catch {
			// ignore
		}
	}
	return { status: originResp.status, body: respText }
}

async function invalidateRecordsCache(edgeCache) {
	if (!edgeCache) return
	await Promise.all(
		CACHED_RECORDS_PAGE_SIZES.map((size) =>
			edgeCache.delete(buildRecordsCacheKey(1, size)).catch(() => {})
		)
	)
}

/**
 * 异步上报解析记录并清理第 1 页边缘缓存（解析命中与未命中共用，避免写库阻塞响应）
 */
function recordParseInBackground(ctx, edgeCache, { openid, inputText, parsedData }) {
	if (!openid || !parsedData || !ctx?.waitUntil) return
	ctx.waitUntil(
		fetch(`${ORIGIN}/api/records`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				openid,
				platform: parsedData.platform || 'unknown',
				media_type: parsedData.project?.type || 'unknown',
				url: inputText,
				title: parsedData.project?.title || parsedData.project?.desc || ''
			})
		})
			.catch(() => {})
			.finally(() => invalidateRecordsCache(edgeCache))
	)
}

/**
 * 借首页 /api/examples 请求在后台分步预热：
 * 1) 先发 1ms 轻量 /api/direct-domains 瞬间拉热并释放 Vercel 容器（不碰 Neon），降低用户进首页秒点解析撞冷启动概率
 * 2) 再按需预热记录页第 1 页（复用刚拉热的容器，缓存新鲜或冷却内直接跳过，不过度唤醒 Neon）
 */
async function warmupOriginAndRecords(edgeCache) {
	const now = Date.now()
	if (now - lastOriginWarmupAt >= ORIGIN_WARMUP_COOLDOWN_MS) {
		lastOriginWarmupAt = now
		try {
			await fetch(`${ORIGIN}/api/direct-domains`, {
				method: 'GET',
				headers: { 'User-Agent': DESKTOP_UA }
			})
		} catch {
			lastOriginWarmupAt = 0
		}
	}

	if (now - lastRecordsWarmupAt < RECORDS_WARMUP_COOLDOWN_MS) return

	if (edgeCache) {
		try {
			const cached = await edgeCache.match(buildRecordsCacheKey(1, DEFAULT_RECORDS_PAGE_SIZE))
			if (cached) return
		} catch {
			// ignore
		}
	}

	lastRecordsWarmupAt = now
	try {
		await fetchAndCacheRecordsPage(edgeCache, 1, DEFAULT_RECORDS_PAGE_SIZE)
	} catch {
		lastRecordsWarmupAt = 0
	}
}

async function proxyToOrigin(request, reqUrl) {
	const target = `${ORIGIN}${reqUrl.pathname}${reqUrl.search}`
	const init = {
		method: request.method,
		headers: {
			'User-Agent': request.headers.get('user-agent') || DESKTOP_UA
		}
	}
	const ct = request.headers.get('content-type')
	if (ct) init.headers['Content-Type'] = ct
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		init.body = await request.text()
	}

	const upstream = await fetch(target, init)
	const respHeaders = new Headers(upstream.headers)
	Object.entries(CORS_HEADERS).forEach(([k, v]) => respHeaders.set(k, v))
	return new Response(upstream.body, { status: upstream.status, headers: respHeaders })
}

export default {
	async fetch(request, env, ctx) {
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: CORS_HEADERS })
		}

		const reqUrl = new URL(request.url)
		const { pathname } = reqUrl
		const edgeCache =
			typeof globalThis.caches !== 'undefined' ? globalThis.caches.default : null

		// 1. 健康检查
		if (pathname === '/' || pathname === '/health') {
			return jsonResponse({
				success: true,
				service: 'dou-cf-worker',
				mode: 'thin-proxy',
				colo: request.cf?.colo || 'unknown',
				status: 'ok'
			})
		}

		// 1.5 受限白名单边缘抓取中继（供 Vercel 源站解析器遇风控/超时切换 Cloudflare 出口 IP 池兜底，不含任何平台解析逻辑）
		if (pathname === '/api/edge-fetch' && request.method === 'POST') {
			const expectedToken = env?.EDGE_FETCH_TOKEN || DEFAULT_EDGE_FETCH_TOKEN
			if (request.headers.get('X-Edge-Token') !== expectedToken) {
				return jsonResponse({ success: false, error: 'Forbidden' }, 403)
			}

			const body = await readRequestBody(request)
			const target = body.url
			if (!target) {
				return jsonResponse({ success: false, error: '请提供 url 参数' }, 400)
			}

			let targetUrl
			try {
				targetUrl = new URL(target)
			} catch {
				return jsonResponse({ success: false, error: '无效的 url 参数' }, 400)
			}

			if (!isAllowedFetchHost(targetUrl.hostname)) {
				return jsonResponse(
					{ success: false, error: `不支持抓取该域名: ${targetUrl.hostname}` },
					403
				)
			}

			const outHeaders = new Headers()
			if (body.headers && typeof body.headers === 'object') {
				for (const [k, v] of Object.entries(body.headers)) {
					if (
						ALLOWED_FETCH_HEADER_NAMES.has(k.toLowerCase()) &&
						v !== undefined &&
						v !== null
					) {
						outHeaders.set(k, String(v))
					}
				}
			}
			if (!outHeaders.has('User-Agent')) {
				outHeaders.set('User-Agent', DESKTOP_UA)
			}

			const redirectMode = body.redirect === 'manual' ? 'manual' : 'follow'
			const timeoutMs = Math.min(Math.max(Number(body.timeoutMs) || 8000, 1500), 9500)
			const controller = new AbortController()
			const timer = setTimeout(() => controller.abort(), timeoutMs)
			try {
				const upstream = await fetch(targetUrl.toString(), {
					method: 'GET',
					headers: outHeaders,
					redirect: redirectMode,
					signal: controller.signal
				})
				const location = upstream.headers.get('location') || ''
				const isManualRedirect =
					redirectMode === 'manual' && upstream.status >= 300 && upstream.status < 400
				const text = isManualRedirect ? '' : await upstream.text()
				return jsonResponse({
					success: true,
					status: upstream.status,
					location,
					finalUrl: upstream.url || targetUrl.toString(),
					contentType: upstream.headers.get('content-type') || '',
					body: text.slice(0, 2 * 1024 * 1024)
				})
			} catch (err) {
				return jsonResponse(
					{ success: false, error: `边缘抓取失败: ${err?.message || 'timeout'}` },
					502
				)
			} finally {
				clearTimeout(timer)
			}
		}

		// 2. 高速流式下载代理（绕过 Vercel 4.5MB 响应限制，支持 Range 分片与降级域名异步上报）
		if (pathname === '/api/proxyFile' || pathname === '/api/download-stream') {
			const target = reqUrl.searchParams.get('url')
			if (!target) return jsonResponse({ success: false, error: '请提供 url 参数' }, 400)

			let targetUrl
			try {
				targetUrl = new URL(target)
			} catch {
				return jsonResponse({ success: false, error: '无效的 url 参数' }, 400)
			}

			const proxyHost = targetUrl.hostname.toLowerCase()
			if (!isAllowedHost(proxyHost)) {
				return jsonResponse(
					{ success: false, error: `不支持代理该域名: ${proxyHost}` },
					403
				)
			}

			// 非 B 站域名走代理时异步通知主站，由主站统一核对 DIRECT_DOMAINS 并按 24h 冷却发邮件
			const isClientFallback = reqUrl.searchParams.get('fallback') === '1'
			const fbPlatform = reqUrl.searchParams.get('platform') || 'unknown'
			const reportKey = `${proxyHost}:${isClientFallback ? 'fb' : 'proxy'}`
			if (
				!BILIBILI_HOST_PATTERN.test(proxyHost) &&
				String(fbPlatform).toLowerCase() !== 'bilibili' &&
				!REPORTED_FALLBACK_KEYS.has(reportKey) &&
				ctx?.waitUntil
			) {
				REPORTED_FALLBACK_KEYS.add(reportKey)
				ctx.waitUntil(
					fetch(`${ORIGIN}/api/report-proxy-fallback`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							host: proxyHost,
							url: targetUrl.toString(),
							platform: fbPlatform,
							mediaType:
								reqUrl.searchParams.get('mediaType') ||
								(pathname === '/api/download-stream' ? 'video' : 'unknown'),
							source: isClientFallback
								? reqUrl.searchParams.get('source') || 'client-fallback'
								: 'worker-proxy',
							reason:
								reqUrl.searchParams.get('reason') ||
								(isClientFallback
									? `客户端直连失败自动降级 Worker ${pathname}`
									: `请求进入 Worker ${pathname}，由主站核查是否缺失白名单`)
						})
					}).catch(() => {})
				)
			}

			const headers = new Headers({ 'User-Agent': DESKTOP_UA })
			const range = request.headers.get('Range')
			if (range && pathname === '/api/proxyFile') headers.set('Range', range)
			if (BILIBILI_HOST_PATTERN.test(proxyHost)) {
				headers.set('Referer', 'https://www.bilibili.com/')
			}

			const upstream = await fetch(targetUrl.toString(), { headers, redirect: 'follow' })
			if (!upstream.ok && upstream.status !== 206) {
				return jsonResponse(
					{ success: false, error: `远程资源不可访问 (HTTP ${upstream.status})` },
					400
				)
			}

			// 非分片完整下载执行单文件大小校验
			const { maxBytes, limitMsg } = getMaxDownloadLimit(env)
			const upstreamLen = parseInt(upstream.headers.get('content-length') || '0', 10)
			if (maxBytes > 0 && upstream.status !== 206 && !range && upstreamLen > maxBytes) {
				try {
					upstream.body?.cancel?.()
				} catch {
					// ignore
				}
				return jsonResponse({ success: false, error: limitMsg }, 400)
			}

			const respHeaders = new Headers(upstream.headers)
			respHeaders.set('Access-Control-Allow-Origin', '*')
			respHeaders.set('Accept-Ranges', 'bytes')
			if (pathname === '/api/download-stream') {
				const title = reqUrl.searchParams.get('title') || 'video'
				respHeaders.set('Content-Type', 'application/octet-stream')
				respHeaders.set(
					'Content-Disposition',
					`attachment; filename="${encodeURIComponent(title)}.mp4"`
				)
			}

			return new Response(upstream.body, { status: upstream.status, headers: respHeaders })
		}

		// 3. 解析接口：5 分钟边缘缓存 + 透传回源主站 src/（单一真相来源）
		if (pathname === '/api/parse' && request.method === 'POST') {
			const body = await readRequestBody(request)
			const inputText = body.shareLink || body.shareText
			if (!inputText) {
				return jsonResponse(
					{ success: false, error: '请提供 shareLink 或 shareText 参数' },
					400
				)
			}

			const isDirect =
				String(body.direct) === '1' || String(reqUrl.searchParams.get('direct')) === '1'
			const noCache =
				String(body.nocache) === '1' || String(reqUrl.searchParams.get('nocache')) === '1'
			const urlMatch = String(inputText).match(
				/(https?:\/\/[a-zA-Z0-9\-._~:/?#@!$&'()*+,;=%]+)/
			)
			const cacheKey = urlMatch
				? new Request(
						`https://cache.dou.internal/parse?direct=${isDirect ? 1 : 0}&url=${encodeURIComponent(urlMatch[1])}`,
						{ method: 'GET' }
					)
				: null

			if (edgeCache && cacheKey && !noCache) {
				try {
					const cached = await edgeCache.match(cacheKey)
					if (cached) {
						const cachedText = await cached.text()
						if (body.openid && ctx?.waitUntil) {
							try {
								const parsed = JSON.parse(cachedText)
								if (parsed?.data) {
									recordParseInBackground(ctx, edgeCache, {
										openid: body.openid,
										inputText,
										parsedData: parsed.data
									})
								}
							} catch {
								// ignore
							}
						}
						return new Response(cachedText, {
							status: 200,
							headers: {
								'Content-Type': 'application/json; charset=utf-8',
								'X-Cache': 'HIT',
								...CORS_HEADERS
							}
						})
					}
				} catch {
					// ignore cache errors
				}
			}

			// 有 ctx.waitUntil 时，源站跳过同步写库，解析完立即响应并在后台异步落库（彻底消除 Neon 休眠对首次解析的阻塞）
			const deferRecordWrite = Boolean(body.openid && ctx?.waitUntil)
			const originResp = await fetch(`${ORIGIN}/api/parse`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					shareText: inputText,
					openid: deferRecordWrite ? '' : body.openid || '',
					direct: isDirect ? 1 : 0
				})
			})
			const respText = await originResp.text()

			if (originResp.status === 200 && ctx?.waitUntil) {
				try {
					const parsed = JSON.parse(respText)
					if (parsed?.success && parsed?.data) {
						if (edgeCache && cacheKey && !noCache) {
							ctx.waitUntil(
								edgeCache.put(
									cacheKey,
									new Response(respText, {
										status: 200,
										headers: {
											'Content-Type': 'application/json; charset=utf-8',
											'Cache-Control': 'public, max-age=300'
										}
									})
								)
							)
						}
						if (deferRecordWrite) {
							recordParseInBackground(ctx, edgeCache, {
								openid: body.openid,
								inputText,
								parsedData: parsed.data
							})
						}
					}
				} catch {
					// ignore
				}
			}

			return new Response(respText, {
				status: originResp.status,
				headers: {
					'Content-Type': 'application/json; charset=utf-8',
					'X-Cache': 'MISS',
					...CORS_HEADERS
				}
			})
		}

		// 4. 首页示例与小程序远程配置：60 秒边缘缓存 + 后台轻量预热 Vercel 与记录页第 1 页
		if (pathname === '/api/examples' && request.method === 'GET') {
			const noCache = String(reqUrl.searchParams.get('nocache')) === '1'
			if (!noCache && ctx?.waitUntil) {
				ctx.waitUntil(warmupOriginAndRecords(edgeCache))
			}

			const cacheKey = new Request(`https://cache.dou.internal/examples${reqUrl.search}`, {
				method: 'GET'
			})
			if (edgeCache && !noCache) {
				try {
					const cached = await edgeCache.match(cacheKey)
					if (cached) {
						const headers = new Headers(cached.headers)
						Object.entries(CORS_HEADERS).forEach(([k, v]) => headers.set(k, v))
						headers.set('X-Cache', 'HIT')
						return new Response(cached.body, { status: 200, headers })
					}
				} catch {
					// ignore
				}
			}

			const originResp = await proxyToOrigin(request, reqUrl)
			if (edgeCache && !noCache && originResp.status === 200 && ctx?.waitUntil) {
				const clone = originResp.clone()
				const cacheHeaders = new Headers(clone.headers)
				cacheHeaders.set('Cache-Control', 'public, max-age=60')
				ctx.waitUntil(
					edgeCache.put(
						cacheKey,
						new Response(clone.body, { status: 200, headers: cacheHeaders })
					)
				)
			}
			return originResp
		}

		// 4.5 解析记录第 1 页：30 秒边缘缓存（忽略 openid 归一化缓存键，写入新记录时自动失效，客户端禁用本地缓存防脏读）
		if (pathname === '/api/records' && request.method === 'GET') {
			const noCache = String(reqUrl.searchParams.get('nocache')) === '1'
			const rawPage = parseInt(reqUrl.searchParams.get('page'), 10)
			const rawSize = parseInt(
				reqUrl.searchParams.get('pageSize') || reqUrl.searchParams.get('limit'),
				10
			)
			const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1
			const pageSize = Number.isInteger(rawSize) && rawSize > 0 ? Math.min(rawSize, 200) : 100
			const canCache =
				edgeCache && !noCache && page === 1 && CACHED_RECORDS_PAGE_SIZES.includes(pageSize)

			if (canCache) {
				const cacheKey = buildRecordsCacheKey(page, pageSize)
				try {
					const cached = await edgeCache.match(cacheKey)
					if (cached) {
						return new Response(cached.body, {
							status: 200,
							headers: {
								'Content-Type': 'application/json; charset=utf-8',
								'Cache-Control': 'no-store',
								'X-Cache': 'HIT',
								...CORS_HEADERS
							}
						})
					}
				} catch {
					// ignore
				}

				const { status, body } = await fetchAndCacheRecordsPage(edgeCache, page, pageSize)
				return new Response(body, {
					status,
					headers: {
						'Content-Type': 'application/json; charset=utf-8',
						'Cache-Control': 'no-store',
						'X-Cache': 'MISS',
						...CORS_HEADERS
					}
				})
			}

			return proxyToOrigin(request, reqUrl)
		}

		if (pathname === '/api/records' && request.method === 'POST') {
			const originResp = await proxyToOrigin(request, reqUrl)
			if (edgeCache && originResp.status === 200 && ctx?.waitUntil) {
				ctx.waitUntil(invalidateRecordsCache(edgeCache))
			}
			return originResp
		}

		// 5. 其余所有 /api/* 路由统一透明透传主站
		if (pathname.startsWith('/api/')) {
			return proxyToOrigin(request, reqUrl)
		}

		return jsonResponse({ success: false, error: 'Not Found' }, 404)
	}
}
