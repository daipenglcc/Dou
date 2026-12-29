const axios = require('axios')
const PlatformProcessor = require('./platformProcessor')
const { transporter, MAIL_FROM, REPORT_EMAIL } = require('./mailer')
const { getDB, query: dbQuery } = require('./db')
const { EXAMPLE_LINKS } = require('./examples')
const { recordFallbackDomainHitAsync } = require('./domainStats')
const {
	extractHostname,
	isAllowedMediaHost,
	isAlwaysProxyHost,
	isNonDirectRelayHost,
	isDirectDomain,
	inferPlatformFromHost,
	inferMediaTypeFromUrl
} = require('./directDomains')

const LOCAL_PARSE_URL =
	process.env.HEALTH_CHECK_PARSE_URL || `http://127.0.0.1:${process.env.PORT || 7777}/api/parse`
const WX_MOCK_REFERER = 'https://servicewechat.com/wx5030420cb6d74ebf/devtools/page-frame.html'
const WX_MOCK_UA =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47'
const WEB_MOCK_ORIGIN = 'https://douyin.vues.cn'

function getBeijingDateKey(input) {
	if (!input) return ''
	const ms = typeof input === 'number' ? input : new Date(input).getTime()
	if (!Number.isFinite(ms)) return ''
	return new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
}

const PLATFORM_NAMES = {
	douyin: '抖音',
	xiaohongshu: '小红书',
	kuaishou: '快手',
	bilibili: '哔哩哔哩',
	toutiao: '今日头条'
}

// 无数据库时的进程内按自然日（北京时间）去重表：host -> 'YYYY-MM-DD'
const memoryNotifiedHosts = new Map()
// 正在发送邮件的域名互斥集，避免同秒并发降级重复发信
const notifyingHosts = new Set()

// 各平台自检测试用例（直接复用 EXAMPLE_LINKS，一处维护）
const TEST_CASES = EXAMPLE_LINKS.map((item) => {
	const urlMatch = item.text.match(/(https?:\/\/[a-zA-Z0-9\-._~:/?#@!$&'()*+,;=%]+)/)
	return {
		name: `${item.platformName} · ${item.type === 'video' ? '视频' : '图集'}`,
		platform: item.platform,
		expectedType: item.type,
		url: urlMatch ? urlMatch[1] : item.text
	}
})

/**
 * 发起 HEAD 探测，若服务端禁用 HEAD（如 403/404/405）或跨洋 HEAD 超时/断连，则降级用 Range GET 探测前 1KB
 */
async function probeHttpResource(url, headers) {
	try {
		const headResp = await axios.head(url, {
			headers,
			maxRedirects: 5,
			timeout: 8000,
			validateStatus: () => true
		})
		if (headResp.status >= 200 && headResp.status < 300) {
			return headResp
		}
	} catch {
		// HEAD 超时或连接中断时自动降级走 Range GET，避免跨洋单次抖动误报
	}

	return axios.get(url, {
		headers: { ...headers, Range: 'bytes=0-1023' },
		maxRedirects: 5,
		timeout: 10000,
		responseType: 'arraybuffer',
		validateStatus: () => true
	})
}

/**
 * 解析探测响应状态、类型、体积与最终重定向 URL
 */
function parseProbeResp(resp, fallbackUrl) {
	const contentType = resp.headers['content-type'] || ''
	let size = resp.headers['content-length'] ? parseInt(resp.headers['content-length'], 10) : null
	const contentRange = resp.headers['content-range'] || ''
	const totalMatch = contentRange.match(/\/(\d+)$/)
	if (totalMatch) {
		size = parseInt(totalMatch[1], 10)
	}
	const finalUrl = resp.request?.res?.responseUrl || fallbackUrl
	const finalHost = extractHostname(finalUrl)
	const corsHeader = resp.headers['access-control-allow-origin'] || ''

	if (resp.status >= 200 && resp.status < 300) {
		if (contentType.includes('text/html')) {
			return {
				ok: false,
				status: resp.status,
				contentType,
				finalUrl,
				finalHost,
				corsHeader,
				reason: '返回的是 HTML 网页而非媒体流'
			}
		}
		return {
			ok: true,
			status: resp.status,
			contentType: contentType.split(';')[0],
			size,
			finalUrl,
			finalHost,
			corsHeader
		}
	}

	return {
		ok: false,
		status: resp.status,
		contentType,
		finalUrl,
		finalHost,
		corsHeader,
		reason: `HTTP ${resp.status}`
	}
}

/**
 * 校验解析出的媒体直链是否可正常访问，同时检测小程序直连与 Web CORS 直连能力
 */
async function checkMediaUrl(url, platform = '') {
	if (!url) return { ok: false, reason: '地址为空' }

	const rawHost = extractHostname(url)
	const alwaysProxy = isAlwaysProxyHost(url, platform)
	const baseHeaders = {
		'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
	}
	if (alwaysProxy) {
		baseHeaders.Referer = 'https://www.bilibili.com/'
	}

	try {
		// 1. 基础媒体可用性探测（含 B 站 Referer 兜底与 Range GET 降级）
		const baseResp = await probeHttpResource(url, baseHeaders)
		const baseResult = parseProbeResp(baseResp, url)
		const finalUrl = baseResult.finalUrl || url
		const finalHost = baseResult.finalHost || rawHost

		if (!baseResult.ok) {
			return {
				...baseResult,
				rawHost,
				finalHost,
				alwaysProxy,
				inDirectWhitelist: isDirectDomain(finalHost),
				wxDirectOk: false,
				webCorsOk: false
			}
		}

		// B 站强防盗链平台或 amemv.com 等 302 调度中转域名必然走代理，不再误判为“缺失白名单”
		if (alwaysProxy || isNonDirectRelayHost(rawHost)) {
			return {
				...baseResult,
				rawHost,
				finalHost,
				alwaysProxy: true,
				inDirectWhitelist: false,
				wxDirectOk: false,
				webCorsOk: false
			}
		}

		// 2. 并行探测：小程序 Referer 直连能力 + Web 端跨域 CORS 能力
		const [wxProbe, webProbe] = await Promise.all([
			probeHttpResource(finalUrl, {
				Referer: WX_MOCK_REFERER,
				'User-Agent': WX_MOCK_UA
			})
				.then((r) => parseProbeResp(r, finalUrl))
				.catch(() => ({ ok: false, status: 0, reason: '微信直连探测异常' })),
			probeHttpResource(finalUrl, {
				Origin: WEB_MOCK_ORIGIN,
				'User-Agent': baseHeaders['User-Agent']
			})
				.then((r) => parseProbeResp(r, finalUrl))
				.catch(() => ({ ok: false, status: 0, corsHeader: '', reason: 'Web直连探测异常' }))
		])

		const resolvedHost = wxProbe.finalHost || webProbe.finalHost || finalHost
		const inDirectWhitelist = isDirectDomain(resolvedHost)
		const wxDirectOk = Boolean(wxProbe.ok)
		const webCorsOk = Boolean(
			webProbe.ok && (webProbe.corsHeader === '*' || webProbe.corsHeader === WEB_MOCK_ORIGIN)
		)

		return {
			...baseResult,
			rawHost,
			finalHost: resolvedHost,
			alwaysProxy: false,
			inDirectWhitelist,
			wxDirectOk,
			webCorsOk
		}
	} catch (e) {
		return {
			ok: false,
			rawHost,
			finalHost: rawHost,
			alwaysProxy,
			inDirectWhitelist: isDirectDomain(rawHost),
			wxDirectOk: false,
			webCorsOk: false,
			reason: e.message
		}
	}
}

/**
 * 格式化字节大小
 */
function formatSize(bytes) {
	if (!bytes || Number.isNaN(bytes)) return '-'
	if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
	return `${Math.round(bytes / 1024)} KB`
}

/**
 * 格式化北京时间 YYYY-MM-DD HH:mm:ss
 */
function getBeijingTime() {
	const d = new Date(Date.now() + 8 * 3600000)
	const iso = d.toISOString()
	return {
		date: iso.slice(0, 10),
		dateTime: `${iso.slice(0, 10)} ${iso.slice(11, 19)}`
	}
}

/**
 * 转义 HTML 特殊字符
 */
function escapeHtml(str) {
	return String(str ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
}

/**
 * 默认请求本机解析接口（不绕外网）；若设置 HEALTH_CHECK_LOCAL=1 则直接调用解析器
 */
async function parseViaProductionOrLocal(item, processor) {
	if (process.env.HEALTH_CHECK_LOCAL === '1') {
		const parser = processor.parsers[item.platform]
		return parser ? await parser.parseUrl(item.url) : await processor.parseShareUrl(item.url)
	}

	const resp = await axios.post(
		LOCAL_PARSE_URL,
		{ shareText: item.url, direct: 1, nocache: 1, skipStats: 1 },
		{
			headers: { 'Content-Type': 'application/json' },
			timeout: 20000,
			validateStatus: () => true
		}
	)
	const body = resp.data
	if (resp.status === 200 && body?.success && body?.data) {
		return body.data
	}
	throw new Error(body?.error || `解析接口返回异常 (HTTP ${resp.status})`)
}

/**
 * 判断单条媒体探测结果是否需要降级走代理，并返回降级原因
 */
function evaluateFallbackEntry(probe, { platform, mediaType, caseName }) {
	if (!probe || !probe.ok || probe.alwaysProxy || !probe.finalHost) return null

	const reasons = []
	if (!probe.inDirectWhitelist) {
		reasons.push('未配置在 DIRECT_DOMAINS 白名单（小程序将降级走代理）')
	}
	if (!probe.wxDirectOk) {
		reasons.push('小程序 Referer 直连受限（将降级走代理）')
	}
	if (!probe.webCorsOk) {
		reasons.push('Web 端缺少 CORS 响应头（将降级走代理）')
	}

	if (reasons.length === 0) return null

	return {
		host: probe.finalHost,
		platform,
		platformName: PLATFORM_NAMES[platform] || platform,
		mediaType,
		caseName,
		wxDirectOk: probe.wxDirectOk,
		webCorsOk: probe.webCorsOk,
		inDirectWhitelist: probe.inDirectWhitelist,
		reason: reasons.join('；'),
		source: '每日自检'
	}
}

/**
 * 检测单个测试用例
 */
async function checkSingleCase(item, processor) {
	const t0 = Date.now()
	try {
		const data = await parseViaProductionOrLocal(item, processor)
		const durationMs = Date.now() - t0
		const project = data?.project || {}
		const urlList = Array.isArray(project.url_list) ? project.url_list : []

		if (urlList.length === 0) {
			return {
				...item,
				ok: false,
				durationMs,
				title: project.title || '',
				author: data?.author?.nickname || '',
				mediaCount: 0,
				hosts: [],
				fallbackDomains: [],
				error: '解析结果 url_list 为空'
			}
		}

		// 按主机去重，主资源必测，图集额外不同主机与封面也一并抽样探测
		const sampleEntries = []
		const seenHosts = new Set()
		urlList.forEach((u, idx) => {
			const h = extractHostname(u)
			if (idx === 0 || (h && !seenHosts.has(h))) {
				if (h) seenHosts.add(h)
				sampleEntries.push({ url: u, mediaType: project.type || item.expectedType })
			}
		})
		if (project.cover) {
			const coverHost = extractHostname(project.cover)
			if (coverHost && !seenHosts.has(coverHost)) {
				seenHosts.add(coverHost)
				sampleEntries.push({ url: project.cover, mediaType: 'cover' })
			}
		}

		const [mediaCheck, ...extraChecks] = await Promise.all(
			sampleEntries.map((entry) => checkMediaUrl(entry.url, item.platform))
		)

		const allChecks = [mediaCheck, ...extraChecks]
		const resolvedHosts = Array.from(new Set(allChecks.map((c) => c.finalHost).filter(Boolean)))

		const fallbackMap = new Map()
		allChecks.forEach((check, idx) => {
			const fb = evaluateFallbackEntry(check, {
				platform: item.platform,
				mediaType: sampleEntries[idx].mediaType,
				caseName: item.name
			})
			if (fb && !fallbackMap.has(fb.host)) {
				fallbackMap.set(fb.host, fb)
			}
		})

		const typeMatch = project.type === item.expectedType
		const ok = mediaCheck.ok && typeMatch

		let error = ''
		if (!typeMatch) {
			error = `类型不匹配: 期望 ${item.expectedType}, 实际 ${project.type}`
		} else if (!mediaCheck.ok) {
			error = `媒体直链异常: ${mediaCheck.reason}`
		}

		return {
			...item,
			ok,
			durationMs,
			type: project.type,
			title: (project.title || '').slice(0, 40),
			author: data?.author?.nickname || '未知用户',
			mediaCount: urlList.length,
			hasCover: Boolean(project.cover),
			mediaType: mediaCheck.contentType || '-',
			mediaSize: formatSize(mediaCheck.size),
			hosts: resolvedHosts,
			alwaysProxy: Boolean(mediaCheck.alwaysProxy),
			fallbackDomains: Array.from(fallbackMap.values()),
			error
		}
	} catch (e) {
		return {
			...item,
			ok: false,
			durationMs: Date.now() - t0,
			title: '',
			author: '',
			mediaCount: 0,
			hasCover: false,
			mediaType: '-',
			mediaSize: '-',
			hosts: [],
			alwaysProxy: false,
			fallbackDomains: [],
			error: e.message
		}
	}
}

/**
 * 判断降级原因是否属于“非域名白名单缺失”（如 302 跳转随机第三方 PCDN、网络超时/取消）
 * 这类原因即使已将源域名加入白名单也会偶发，不应重复推送“待配置域名”告警
 */
function isNonConfigFallbackReason(reason) {
	const text = String(reason || '')
	return (
		/redirect url not in domain list/i.test(text) ||
		/timeout|timed out|abort|cancel|network|socket|ECONN|ERR_CONNECTION|interrupted/i.test(text)
	)
}

/**
 * 判断已在 DIRECT_DOMAINS 中的域名是否仍需告警（仅限未配微信后台白名单或防盗链/CORS 策略变更）
 */
function needsConfigAlertForWhitelistedHost(reason) {
	const text = String(reason || '')
	if (isNonConfigFallbackReason(text)) return false
	return /url not in domain list|CORS|403/i.test(text)
}

/**
 * 查询数据库中近期线上真实触发的未配置降级代理域名：
 * - 未收录在 DIRECT_DOMAINS 中的新域名：保留最近 7 天提醒，直到补入白名单
 * - 已收录在 DIRECT_DOMAINS 中的域名：仅当最近 24 小时内仍触发微信后台漏配/CORS/403 时提醒，避免历史旧记录连续 7 天幽灵误报
 */
async function fetchRecentReportedFallbackDomains() {
	if (!getDB()) return []

	try {
		const nowMs = Date.now()
		const sinceIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString()
		const whitelistedAlertWindowMs = 24 * 60 * 60 * 1000
		const res = await dbQuery(
			`
			SELECT host, platform, media_type, source, reason, hit_count, updated_at
			FROM proxy_fallback_domains
			WHERE updated_at >= ?
			ORDER BY updated_at DESC
			LIMIT 50
		`,
			[sinceIso]
		)
		if (!res) return []
		return (res.rows || [])
			.filter(
				(row) =>
					row.host &&
					!isAlwaysProxyHost(row.host, row.platform) &&
					!isNonDirectRelayHost(row.host)
			)
			.filter((row) => {
				if (!isDirectDomain(row.host)) return true
				if (!needsConfigAlertForWhitelistedHost(row.reason)) return false
				const updatedMs = new Date(row.updated_at).getTime()
				return Number.isFinite(updatedMs) && nowMs - updatedMs <= whitelistedAlertWindowMs
			})
			.map((row) => {
				const inWhitelist = isDirectDomain(row.host)
				const rawReason = row.reason || '线上触发代理降级'
				const displayReason = inWhitelist
					? `[已在 direct-domains.json，请核对微信后台] ${rawReason}`
					: rawReason
				return {
					host: row.host,
					platform: row.platform || 'unknown',
					platformName: PLATFORM_NAMES[row.platform] || row.platform || '未知平台',
					mediaType: row.media_type || 'unknown',
					source: `线上降级(${row.source || 'web'} · ${row.hit_count || 1}次)`,
					inDirectWhitelist: inWhitelist,
					reason: displayReason
				}
			})
	} catch (e) {
		console.warn('[healthCheck] 查询线上降级域名记录失败:', e.message)
		return []
	}
}

/**
 * 执行全部平台的解析自检（跨平台并行、同平台内串行，兼顾速度与防并发风控）
 */
async function runHealthCheck() {
	const processor = new PlatformProcessor()
	const startedAt = Date.now()

	// 按平台分组：不同平台并发执行，同一平台内串行执行
	const platformGroups = new Map()
	TEST_CASES.forEach((item, index) => {
		if (!platformGroups.has(item.platform)) {
			platformGroups.set(item.platform, [])
		}
		platformGroups.get(item.platform).push({ item, index })
	})

	const results = new Array(TEST_CASES.length)
	await Promise.all([
		...Array.from(platformGroups.values()).map(async (entries) => {
			for (const { item, index } of entries) {
				results[index] = await checkSingleCase(item, processor)
			}
		})
	])

	const reportedFallbackDomains = await fetchRecentReportedFallbackDomains()

	// 汇总本次自检 + 线上上报的所有降级代理域名（按 host 去重）
	const fallbackDomainMap = new Map()
	results.forEach((r) => {
		;(r.fallbackDomains || []).forEach((fb) => {
			if (!fallbackDomainMap.has(fb.host)) {
				fallbackDomainMap.set(fb.host, fb)
			}
		})
	})
	reportedFallbackDomains.forEach((fb) => {
		if (!fallbackDomainMap.has(fb.host)) {
			fallbackDomainMap.set(fb.host, fb)
		}
	})

	const proxyFallbackDomains = Array.from(fallbackDomainMap.values())
	const passed = results.filter((r) => r.ok).length
	const failed = results.length - passed
	const totalMs = Date.now() - startedAt
	const { date, dateTime } = getBeijingTime()

	return {
		date,
		dateTime,
		total: results.length,
		passed,
		failed,
		totalMs,
		proxyFallbackDomains,
		results
	}
}

/**
 * 构造邮件 HTML 与纯文本内容
 */
function buildReportEmail(report) {
	const fallbackList = Array.isArray(report.proxyFallbackDomains)
		? report.proxyFallbackDomains
		: []
	const statusIcon = report.failed === 0 ? '✅ 全部正常' : `❌ 异常 ${report.failed} 项`
	const fallbackTag =
		fallbackList.length > 0 ? ` · ⚠️ ${fallbackList.length} 个降级代理域名待配置` : ''
	const subject = `[Dou] 每日解析自检 ${statusIcon}${fallbackTag} (${report.passed}/${report.total}) - ${report.date}`

	const textLines = [
		'Dou 多平台解析每日自检日志',
		`检测时间: ${report.dateTime} (北京时间)`,
		`总计: ${report.total} 项 | 正常: ${report.passed} | 异常: ${report.failed} | 待配置降级域名: ${fallbackList.length} | 总耗时: ${(report.totalMs / 1000).toFixed(2)}s`,
		'',
		...report.results.map((r) => {
			const mark = r.ok ? '[OK]' : '[FAIL]'
			const hostsStr = r.hosts && r.hosts.length ? ` | 域名: ${r.hosts.join(', ')}` : ''
			const detail = r.ok
				? `${r.title} (${r.author}) | ${r.mediaCount}项 ${r.mediaType} ${r.mediaSize}${hostsStr}`
				: `错误: ${r.error}`
			return `${mark} ${r.name} (${r.durationMs}ms) - ${detail}`
		})
	]

	if (fallbackList.length > 0) {
		textLines.push(
			'',
			'=== ⚠️ 出现降级为代理的域名清单（请配置到微信小程序 downloadFile 合法域名 & DIRECT_DOMAINS）===',
			...fallbackList.map(
				(f) => `- https://${f.host}  [${f.platformName} / ${f.source}] 原因: ${f.reason}`
			)
		)
	}

	const rowsHtml = report.results
		.map((r) => {
			const badge = r.ok
				? '<span style="color:#16a34a;font-weight:600;">✅ 正常</span>'
				: '<span style="color:#dc2626;font-weight:600;">❌ 异常</span>'

			let directTag = ''
			if (r.ok) {
				if (r.alwaysProxy) {
					directTag =
						' <span style="background:#eef2ff;color:#4f46e5;padding:1px 6px;border-radius:10px;font-size:11px;">平台必走代理</span>'
				} else if (r.fallbackDomains && r.fallbackDomains.length > 0) {
					directTag =
						' <span style="background:#fef3c7;color:#b45309;padding:1px 6px;border-radius:10px;font-size:11px;">⚠️ 降级代理(待配置)</span>'
				} else {
					directTag =
						' <span style="background:#dcfce7;color:#15803d;padding:1px 6px;border-radius:10px;font-size:11px;">🚀 直连正常</span>'
				}
			}

			const hostsLine =
				r.hosts && r.hosts.length > 0
					? `<br><span style="color:#475569;font-size:12px;">域名: ${escapeHtml(r.hosts.join(', '))}</span>`
					: ''

			const detail = r.ok
				? `${escapeHtml(r.title)}${directTag}<br><span style="color:#666;font-size:12px;">作者: ${escapeHtml(r.author)} · ${r.mediaCount} 个资源 · ${escapeHtml(r.mediaType)} · ${escapeHtml(r.mediaSize)}</span>${hostsLine}`
				: `<span style="color:#dc2626;">${escapeHtml(r.error)}</span>`
			return `<tr>
				<td style="padding:8px 10px;border-bottom:1px solid #eee;white-space:nowrap;">${escapeHtml(r.name)}</td>
				<td style="padding:8px 10px;border-bottom:1px solid #eee;white-space:nowrap;">${badge}</td>
				<td style="padding:8px 10px;border-bottom:1px solid #eee;white-space:nowrap;">${r.durationMs}ms</td>
				<td style="padding:8px 10px;border-bottom:1px solid #eee;">${detail}</td>
			</tr>`
		})
		.join('')

	const fallbackSectionHtml =
		fallbackList.length > 0
			? `
			<div style="margin-top:20px;padding:14px 16px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;">
				<h3 style="margin:0 0 8px;font-size:15px;color:#92400e;">⚠️ 发现 ${fallbackList.length} 个降级为代理的域名（待配置）</h3>
				<p style="margin:0 0 10px;font-size:13px;color:#78350f;">
					可直接复制以下域名配置到微信小程序后台 <strong>downloadFile 合法域名</strong>（上限 200 个），并同步补充到 <code>config/direct-domains.json</code>（提交自动同步 OSS 热生效）：
				</p>
				<pre style="margin:0 0 12px;padding:10px 12px;background:#fff;border:1px solid #fcd34d;border-radius:6px;font-size:13px;line-height:1.6;color:#1e293b;overflow-x:auto;">${escapeHtml(fallbackList.map((f) => `https://${f.host}`).join('\n'))}</pre>
				<table style="width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #fde68a;">
					<thead>
						<tr style="background:#fef3c7;text-align:left;">
							<th style="padding:6px 8px;border-bottom:1px solid #fde68a;">域名</th>
							<th style="padding:6px 8px;border-bottom:1px solid #fde68a;">平台</th>
							<th style="padding:6px 8px;border-bottom:1px solid #fde68a;">触发来源</th>
							<th style="padding:6px 8px;border-bottom:1px solid #fde68a;">原因</th>
						</tr>
					</thead>
					<tbody>
						${fallbackList
							.map(
								(f) => `<tr>
							<td style="padding:6px 8px;border-bottom:1px solid #fef3c7;font-family:monospace;">https://${escapeHtml(f.host)}</td>
							<td style="padding:6px 8px;border-bottom:1px solid #fef3c7;white-space:nowrap;">${escapeHtml(f.platformName)}</td>
							<td style="padding:6px 8px;border-bottom:1px solid #fef3c7;white-space:nowrap;">${escapeHtml(f.source)}</td>
							<td style="padding:6px 8px;border-bottom:1px solid #fef3c7;color:#92400e;">${escapeHtml(f.reason)}</td>
						</tr>`
							)
							.join('')}
					</tbody>
				</table>
			</div>
		`
			: ''

	const html = `
		<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:760px;margin:0 auto;color:#222;">
			<h2 style="margin-bottom:8px;">Dou 多平台解析每日自检报告</h2>
			<p style="color:#555;margin-top:0;">
				检测时间：<strong>${escapeHtml(report.dateTime)}</strong>（北京时间）<br>
				汇总：共 <strong>${report.total}</strong> 项，正常 <strong style="color:#16a34a;">${report.passed}</strong> 项，异常 <strong style="color:${report.failed > 0 ? '#dc2626' : '#16a34a'};">${report.failed}</strong> 项，待配置降级域名 <strong style="color:${fallbackList.length > 0 ? '#d97706' : '#16a34a'};">${fallbackList.length}</strong> 个，总耗时 ${(report.totalMs / 1000).toFixed(2)}s
			</p>
			<table style="width:100%;border-collapse:collapse;font-size:14px;border:1px solid #eee;">
				<thead>
					<tr style="background:#f8fafc;text-align:left;">
						<th style="padding:8px 10px;border-bottom:1px solid #ddd;">平台 / 类型</th>
						<th style="padding:8px 10px;border-bottom:1px solid #ddd;">状态</th>
						<th style="padding:8px 10px;border-bottom:1px solid #ddd;">耗时</th>
						<th style="padding:8px 10px;border-bottom:1px solid #ddd;">解析详情</th>
					</tr>
				</thead>
				<tbody>${rowsHtml}</tbody>
			</table>
			${fallbackSectionHtml}
		</div>
	`

	return {
		subject,
		text: textLines.join('\n'),
		html
	}
}

/**
 * 执行每日自检并将日志发送到指定邮箱
 */
async function runHealthCheckAndNotify(to = REPORT_EMAIL) {
	console.log('[healthCheck] 开始执行每日各平台解析自检...')
	const report = await runHealthCheck()
	const { subject, text, html } = buildReportEmail(report)

	await transporter.sendMail({
		from: MAIL_FROM,
		to,
		subject,
		text,
		html
	})

	console.log(
		`[healthCheck] 自检完成 (${report.passed}/${report.total}，待配置降级域名 ${report.proxyFallbackDomains.length} 个)，日志已发送至 ${to}`
	)
	return report
}

/**
 * 线上运行期间出现“降级为代理”时记录该域名，并在 24 小时冷却期外立即发送邮件提醒配置
 */
async function reportProxyFallbackDomain({
	host,
	url = '',
	platform = 'unknown',
	mediaType = 'unknown',
	reason = '直连受限降级为代理',
	source = 'web'
} = {}) {
	const resolvedHost = extractHostname(host || url)
	if (!resolvedHost) {
		return { accepted: false, skipped: true, reason: 'invalid_host' }
	}
	if (!isAllowedMediaHost(resolvedHost)) {
		return { accepted: false, skipped: true, reason: 'host_not_allowed' }
	}
	if (isAlwaysProxyHost(resolvedHost, platform) || isNonDirectRelayHost(resolvedHost)) {
		return { accepted: false, skipped: true, reason: 'always_proxy_platform' }
	}

	const inWhitelist = isDirectDomain(resolvedHost)
	const nowMs = Date.now()
	const { dateTime } = getBeijingTime()
	const rawPlatform = String(platform || '').trim()
	const resolvedPlatform =
		rawPlatform && rawPlatform !== 'unknown' ? rawPlatform : inferPlatformFromHost(resolvedHost)
	const rawMediaType = String(mediaType || '').trim()
	const resolvedMediaType =
		rawMediaType && rawMediaType !== 'unknown'
			? rawMediaType
			: inferMediaTypeFromUrl(resolvedHost, url)
	const safePlatform = resolvedPlatform.slice(0, 50)
	const safeMediaType = resolvedMediaType.slice(0, 20)
	const safeSource = String(source || 'web').slice(0, 30)
	const safeReason = String(reason || '直连受限降级为代理').slice(0, 300)
	const safeUrl = String(url || '').slice(0, 1000)

	// 代理层自动探测仅提醒“尚未收录到 DIRECT_DOMAINS 的新子域名”，避免已知域名重复发邮件
	if (inWhitelist && (source === 'worker-proxy' || source === 'origin-proxy')) {
		return { accepted: false, skipped: true, reason: 'already_in_direct_domains' }
	}
	// 已在白名单的域名仅在明确属于配置/策略问题（如微信后台漏配 url not in domain list、CORS/403）时才告警；
	// 其余偶发错误（如视频链接过期 HTTP 404/5xx、302 随机 PCDN 跳转、网络超时）仅保留日志与降级计数，避免误报
	if (inWhitelist && !needsConfigAlertForWhitelistedHost(reason)) {
		console.log(
			`[proxyFallback] 跳过非配置类降级告警: host=${resolvedHost} source=${safeSource} reason=${safeReason}`
		)
		recordFallbackDomainHitAsync({
			host: resolvedHost,
			platform: safePlatform,
			mediaType: safeMediaType
		})
		return { accepted: false, skipped: true, reason: 'non_config_fallback_reason' }
	}

	recordFallbackDomainHitAsync({
		host: resolvedHost,
		platform: safePlatform,
		mediaType: safeMediaType
	})

	const todayDateKey = getBeijingDateKey(nowMs)
	let shouldNotify = false
	let dbAvailable = Boolean(getDB())

	if (dbAvailable) {
		try {
			const nowIso = new Date(nowMs).toISOString()
			const existing = await dbQuery(
				'SELECT last_notified_at FROM proxy_fallback_domains WHERE host = ? LIMIT 1',
				[resolvedHost]
			)
			const lastNotifiedAt = existing?.rows?.[0]?.last_notified_at
			const lastDateKey = getBeijingDateKey(lastNotifiedAt)
			shouldNotify = lastDateKey !== todayDateKey

			// 先落库降级记录但不提前写入 last_notified_at，待 SMTP 真正发信成功后再更新冷却时间
			await dbQuery(
				`
				INSERT INTO proxy_fallback_domains
					(host, platform, media_type, source, reason, sample_url, hit_count, last_notified_at, created_at, updated_at)
				VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)
				ON CONFLICT (host) DO UPDATE SET
					platform = EXCLUDED.platform,
					media_type = EXCLUDED.media_type,
					source = EXCLUDED.source,
					reason = EXCLUDED.reason,
					sample_url = CASE WHEN EXCLUDED.sample_url <> '' THEN EXCLUDED.sample_url ELSE proxy_fallback_domains.sample_url END,
					hit_count = proxy_fallback_domains.hit_count + 1,
					updated_at = ?
				`,
				[
					resolvedHost,
					safePlatform,
					safeMediaType,
					safeSource,
					safeReason,
					safeUrl,
					nowIso,
					nowIso,
					nowIso
				]
			)
		} catch (dbErr) {
			dbAvailable = false
			console.warn('[proxyFallback] 数据库记录失败，降级使用内存去重:', dbErr.message)
			const prevDateKey = memoryNotifiedHosts.get(resolvedHost) || ''
			shouldNotify = prevDateKey !== todayDateKey
		}
	} else {
		const prevDateKey = memoryNotifiedHosts.get(resolvedHost) || ''
		shouldNotify = prevDateKey !== todayDateKey
	}

	if (!shouldNotify) {
		return {
			accepted: true,
			notified: false,
			host: resolvedHost,
			reason: 'daily_limit_reached'
		}
	}

	if (notifyingHosts.has(resolvedHost)) {
		return {
			accepted: true,
			notified: false,
			host: resolvedHost,
			reason: 'notify_in_flight'
		}
	}

	const platformName = PLATFORM_NAMES[safePlatform] || safePlatform
	const subject = `[Dou] 降级代理域名待配置: ${resolvedHost} (${platformName})`
	const text = [
		'Dou 检测到媒体下载触发了代理降级，请确认是否补充配置到直连白名单：',
		'',
		`待配置域名: https://${resolvedHost}`,
		`所属平台: ${platformName}`,
		`媒体类型: ${safeMediaType}`,
		`触发来源: ${safeSource}`,
		`降级原因: ${safeReason}`,
		`当前是否在 DIRECT_DOMAINS 中: ${inWhitelist ? '是（可能发生 CORS/防盗链变更）' : '否（新增子域名）'}`,
		`触发时间: ${dateTime} (北京时间)`,
		'',
		'配置建议：',
		`1. 微信小程序后台 -> 开发管理 -> 服务器域名 -> downloadFile 合法域名（上限 200 个）：添加 https://${resolvedHost}`,
		'2. 同步补充到项目 config/direct-domains.json 并提交（自动同步 OSS 热生效，同域名每天最多提醒一次）'
	].join('\n')

	const html = `
		<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:680px;margin:0 auto;color:#222;">
			<h2 style="margin-bottom:10px;color:#b45309;">⚠️ 检测到下载降级为代理（新域名待配置）</h2>
			<p style="margin:0 0 12px;color:#555;">系统在运行期间捕获到直连受限或未在白名单中的媒体域名，可直接复制以下域名去配置：</p>
			<pre style="margin:0 0 16px;padding:12px 14px;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;font-size:15px;font-weight:600;color:#1e293b;">https://${escapeHtml(resolvedHost)}</pre>
			<table style="width:100%;border-collapse:collapse;font-size:14px;border:1px solid #eee;">
				<tbody>
					<tr><td style="padding:8px 10px;background:#f8fafc;width:140px;border-bottom:1px solid #eee;">所属平台</td><td style="padding:8px 10px;border-bottom:1px solid #eee;">${escapeHtml(platformName)}</td></tr>
					<tr><td style="padding:8px 10px;background:#f8fafc;border-bottom:1px solid #eee;">媒体类型</td><td style="padding:8px 10px;border-bottom:1px solid #eee;">${escapeHtml(safeMediaType)}</td></tr>
					<tr><td style="padding:8px 10px;background:#f8fafc;border-bottom:1px solid #eee;">触发来源</td><td style="padding:8px 10px;border-bottom:1px solid #eee;">${escapeHtml(safeSource)}</td></tr>
					<tr><td style="padding:8px 10px;background:#f8fafc;border-bottom:1px solid #eee;">降级原因</td><td style="padding:8px 10px;border-bottom:1px solid #eee;color:#b45309;">${escapeHtml(safeReason)}</td></tr>
					<tr><td style="padding:8px 10px;background:#f8fafc;border-bottom:1px solid #eee;">白名单状态</td><td style="padding:8px 10px;border-bottom:1px solid #eee;">${inWhitelist ? '已在 DIRECT_DOMAINS（可能出现 CORS/防盗链变更）' : '尚未在 DIRECT_DOMAINS 中'}</td></tr>
					<tr><td style="padding:8px 10px;background:#f8fafc;">触发时间</td><td style="padding:8px 10px;">${escapeHtml(dateTime)}（北京时间）</td></tr>
				</tbody>
			</table>
			<p style="margin-top:14px;font-size:12px;color:#64748b;">
				提示：同一域名每天最多发送 1 封提醒邮件。配置到微信小程序 <code>downloadFile</code> 合法域名后，同步更新 <code>config/direct-domains.json</code> 并提交（自动同步 OSS）即可停止该域名提醒。
			</p>
		</div>
	`

	notifyingHosts.add(resolvedHost)
	try {
		await transporter.sendMail({
			from: MAIL_FROM,
			to: REPORT_EMAIL,
			subject,
			text,
			html
		})
		memoryNotifiedHosts.set(resolvedHost, todayDateKey)
		if (dbAvailable && getDB()) {
			const notifiedIso = new Date().toISOString()
			await dbQuery(
				'UPDATE proxy_fallback_domains SET last_notified_at = ?, updated_at = ? WHERE host = ?',
				[notifiedIso, notifiedIso, resolvedHost]
			).catch((updateErr) => {
				console.warn('[proxyFallback] 更新 last_notified_at 失败:', updateErr.message)
			})
		}
		console.log(`[proxyFallback] 已发送降级域名提醒邮件: ${resolvedHost} -> ${REPORT_EMAIL}`)
		return { accepted: true, notified: true, host: resolvedHost }
	} catch (mailErr) {
		console.error('[proxyFallback] 发送降级域名提醒邮件失败:', mailErr.message)
		return { accepted: true, notified: false, host: resolvedHost, error: mailErr.message }
	} finally {
		notifyingHosts.delete(resolvedHost)
	}
}

module.exports = {
	runHealthCheck,
	runHealthCheckAndNotify,
	reportProxyFallbackDomain
}
