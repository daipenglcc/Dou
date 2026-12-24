const { query: dbQuery } = require('./db')
const {
	DIRECT_DOMAINS,
	extractHostname,
	isDirectDomain,
	isAlwaysProxyHost,
	inferPlatformFromHost,
	inferMediaTypeFromUrl
} = require('./directDomains')
const { getPlatformMeta } = require('./mpConfig')

function getBeijingTimestamp() {
	return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
}

function getRootSuffix(host) {
	const parts = String(host || '')
		.toLowerCase()
		.split('.')
		.filter(Boolean)
	if (parts.length <= 2) return host
	return parts.slice(-2).join('.')
}

function getHostPattern(host) {
	const h = String(host || '').toLowerCase()
	if (!h) return 'other'
	if (/^v\d+-default\.365yg\.com$/.test(h)) return 'v{N}-default.365yg.com'
	if (/^v\d+-[a-z0-9-]+-default\.365yg\.com$/.test(h)) return 'v{N}-{区域}-default.365yg.com'
	if (/^v\d+-v\d+-default.*\.douyinvod\.com$/.test(h)) return 'v{N}-v2-default-*.douyinvod.com'
	if (/^v\d+-dy-o.*\.zjcdn\.com$/.test(h)) return 'v{N}-dy-o*.zjcdn.com'
	if (/^p\d+-pc-sign\.douyinpic\.com$/.test(h)) return 'p{N}-pc-sign.douyinpic.com'
	if (/^p\d+-sign\.douyinpic\.com$/.test(h)) return 'p{N}-sign.douyinpic.com'
	if (/^p\d+-[a-z0-9-]+-sign\.douyinpic\.com$/.test(h)) return 'p{N}-{节点}-sign.douyinpic.com'
	if (/^sns-video-[a-z0-9]+\.xhscdn\.com$/.test(h)) return 'sns-video-{节点}.xhscdn.com'
	if (/^sns-(?:img|webpic)-[a-z0-9]+\.xhscdn\.com$/.test(h))
		return 'sns-img/webpic-{节点}.xhscdn.com'
	if (/^p\d+\.a\.yximgs\.com$/.test(h)) return 'p{N}.a.yximgs.com'
	if (/^[a-z]+mov\d*\.a\.kwimgs\.com$/.test(h)) return '{节点}mov2.a.kwimgs.com'
	return `*.${getRootSuffix(h)}`
}

/**
 * 异步记录一次解析产出的全部真实媒体 CDN 域名（同一次解析同一域名去重只记 1 次）
 */
function recordParsedDomainsAsync(videoInfo) {
	if (!videoInfo || !videoInfo.project) return
	const platform = videoInfo.platform || 'unknown'
	const projectType = videoInfo.project.type || 'unknown'
	const urlItems = []

	if (Array.isArray(videoInfo.project.url_list)) {
		for (const u of videoInfo.project.url_list) {
			if (u) urlItems.push({ url: u, mediaType: projectType })
		}
	}
	if (videoInfo.project.cover) {
		urlItems.push({ url: videoInfo.project.cover, mediaType: 'image' })
	}

	const hostMap = new Map()
	for (const item of urlItems) {
		const raw = String(item.url).trim()
		if (!raw || raw.includes('/api/proxyFile?url=')) continue
		const host = extractHostname(raw)
		if (!host || host === 'douyin.vues.cn' || host === 'download.vues.cn') continue
		if (!hostMap.has(host)) {
			hostMap.set(host, {
				host,
				platform: platform !== 'unknown' ? platform : inferPlatformFromHost(host),
				mediaType:
					item.mediaType !== 'unknown' ? item.mediaType : inferMediaTypeFromUrl(host, raw)
			})
		}
	}

	if (hostMap.size === 0) return
	const nowStr = getBeijingTimestamp()

	Promise.all(
		Array.from(hostMap.values()).map((entry) =>
			dbQuery(
				`
				INSERT INTO domain_hit_stats
					(host, platform, media_type, hit_count, fallback_count, first_seen_at, last_seen_at)
				VALUES (?, ?, ?, 1, 0, ?, ?)
				ON CONFLICT (host) DO UPDATE SET
					platform = CASE WHEN EXCLUDED.platform <> 'unknown' THEN EXCLUDED.platform ELSE domain_hit_stats.platform END,
					media_type = CASE WHEN EXCLUDED.media_type <> 'unknown' THEN EXCLUDED.media_type ELSE domain_hit_stats.media_type END,
					hit_count = domain_hit_stats.hit_count + 1,
					last_seen_at = EXCLUDED.last_seen_at
				`,
				[entry.host, entry.platform, entry.mediaType, nowStr, nowStr]
			)
		)
	).catch((err) => {
		console.warn('[domainStats] 记录解析域名统计失败:', err.message)
	})
}

/**
 * 异步累加代理降级次数（供 healthCheck.reportProxyFallbackDomain 调用）
 */
function recordFallbackDomainHitAsync({ host, platform = 'unknown', mediaType = 'unknown' }) {
	const resolvedHost = extractHostname(host)
	if (!resolvedHost) return
	const nowStr = getBeijingTimestamp()
	const resolvedPlatform =
		platform && platform !== 'unknown' ? platform : inferPlatformFromHost(resolvedHost)
	const resolvedMediaType =
		mediaType && mediaType !== 'unknown' ? mediaType : inferMediaTypeFromUrl(resolvedHost, '')

	dbQuery(
		`
		INSERT INTO domain_hit_stats
			(host, platform, media_type, hit_count, fallback_count, first_seen_at, last_seen_at)
		VALUES (?, ?, ?, 0, 1, ?, ?)
		ON CONFLICT (host) DO UPDATE SET
			platform = CASE WHEN EXCLUDED.platform <> 'unknown' THEN EXCLUDED.platform ELSE domain_hit_stats.platform END,
			media_type = CASE WHEN EXCLUDED.media_type <> 'unknown' THEN EXCLUDED.media_type ELSE domain_hit_stats.media_type END,
			fallback_count = domain_hit_stats.fallback_count + 1,
			last_seen_at = EXCLUDED.last_seen_at
		`,
		[resolvedHost, resolvedPlatform, resolvedMediaType, nowStr, nowStr]
	).catch((err) => {
		console.warn('[domainStats] 记录降级域名统计失败:', err.message)
	})
}

/**
 * 聚合全部白名单域名 + 真实命中/降级统计 + 后缀与前缀规律
 */
async function getDomainStatsReport() {
	const [hitRes, fbRes] = await Promise.all([
		dbQuery(`
			SELECT host, platform, media_type, hit_count, fallback_count, first_seen_at, last_seen_at
			FROM domain_hit_stats
		`),
		dbQuery(`
			SELECT host, platform, media_type, hit_count, updated_at
			FROM proxy_fallback_domains
		`)
	])

	const statsByHost = new Map()

	for (const row of hitRes?.rows || []) {
		const host = extractHostname(row.host)
		if (!host) continue
		statsByHost.set(host, {
			host,
			platform: row.platform || inferPlatformFromHost(host),
			media_type: row.media_type || inferMediaTypeFromUrl(host, ''),
			hit_count: Number(row.hit_count) || 0,
			fallback_count: Number(row.fallback_count) || 0,
			first_seen_at: row.first_seen_at || '',
			last_seen_at: row.last_seen_at || ''
		})
	}

	// 将历史 proxy_fallback_domains 中的计数合并进来，确保升级后立刻能看到历史降级碰撞
	for (const row of fbRes?.rows || []) {
		const host = extractHostname(row.host)
		if (!host) continue
		const existing = statsByHost.get(host)
		const histFbCount = Number(row.hit_count) || 0
		if (existing) {
			existing.fallback_count = Math.max(existing.fallback_count, histFbCount)
			if (!existing.last_seen_at && row.updated_at) {
				existing.last_seen_at = String(row.updated_at).replace('T', ' ').slice(0, 19)
			}
		} else {
			statsByHost.set(host, {
				host,
				platform: row.platform || inferPlatformFromHost(host),
				media_type: row.media_type || inferMediaTypeFromUrl(host, ''),
				hit_count: 0,
				fallback_count: histFbCount,
				first_seen_at: '',
				last_seen_at: row.updated_at
					? String(row.updated_at).replace('T', ' ').slice(0, 19)
					: ''
			})
		}
	}

	// 确保当前白名单中全部域名都出现在报表中（0 次命中的标记为 unused）
	for (const wlHost of DIRECT_DOMAINS) {
		const host = extractHostname(wlHost)
		if (!host || statsByHost.has(host)) continue
		statsByHost.set(host, {
			host,
			platform: inferPlatformFromHost(host),
			media_type: inferMediaTypeFromUrl(host, ''),
			hit_count: 0,
			fallback_count: 0,
			first_seen_at: '',
			last_seen_at: ''
		})
	}

	const rawList = Array.from(statsByHost.values())
	const totalHits = rawList.reduce((acc, item) => acc + item.hit_count, 0)
	const totalFallbacks = rawList.reduce((acc, item) => acc + item.fallback_count, 0)

	const domains = rawList
		.map((item) => {
			const inWhitelist = isDirectDomain(item.host)
			const alwaysProxy = isAlwaysProxyHost(item.host, item.platform)
			const totalActivity = item.hit_count + item.fallback_count
			const meta = getPlatformMeta(item.platform)
			let status = 'unused'
			if (!inWhitelist && !alwaysProxy) {
				status = 'unlisted'
			} else if (totalActivity > 0) {
				status = 'active'
			}
			return {
				...item,
				platform_name: meta.name || item.platform,
				suffix: getRootSuffix(item.host),
				pattern: getHostPattern(item.host),
				in_whitelist: inWhitelist,
				always_proxy: alwaysProxy,
				total_activity: totalActivity,
				hit_ratio:
					totalHits > 0 ? Number(((item.hit_count / totalHits) * 100).toFixed(1)) : 0,
				status
			}
		})
		.sort((a, b) => {
			if (b.total_activity !== a.total_activity) return b.total_activity - a.total_activity
			if (a.status === 'unlisted' && b.status !== 'unlisted') return -1
			if (b.status === 'unlisted' && a.status !== 'unlisted') return 1
			return a.host.localeCompare(b.host)
		})

	// 按平台聚合
	const platformMap = new Map()
	// 按规律前缀聚合
	const patternMap = new Map()

	for (const d of domains) {
		const pKey = d.platform || 'unknown'
		if (!platformMap.has(pKey)) {
			platformMap.set(pKey, {
				platform: pKey,
				platform_name: d.platform_name,
				whitelist_count: 0,
				active_count: 0,
				unused_count: 0,
				unlisted_count: 0,
				hit_count: 0,
				fallback_count: 0
			})
		}
		const pStat = platformMap.get(pKey)
		if (d.in_whitelist) pStat.whitelist_count += 1
		if (d.status === 'active') pStat.active_count += 1
		if (d.status === 'unused') pStat.unused_count += 1
		if (d.status === 'unlisted') pStat.unlisted_count += 1
		pStat.hit_count += d.hit_count
		pStat.fallback_count += d.fallback_count

		if (!patternMap.has(d.pattern)) {
			patternMap.set(d.pattern, {
				pattern: d.pattern,
				suffix: d.suffix,
				domain_count: 0,
				active_domain_count: 0,
				unused_domain_count: 0,
				unlisted_domain_count: 0,
				hit_count: 0,
				fallback_count: 0
			})
		}
		const pat = patternMap.get(d.pattern)
		pat.domain_count += 1
		if (d.status === 'active') pat.active_domain_count += 1
		if (d.status === 'unused') pat.unused_domain_count += 1
		if (d.status === 'unlisted') pat.unlisted_domain_count += 1
		pat.hit_count += d.hit_count
		pat.fallback_count += d.fallback_count
	}

	const platforms = Array.from(platformMap.values()).sort(
		(a, b) => b.hit_count + b.fallback_count - (a.hit_count + a.fallback_count)
	)
	const patterns = Array.from(patternMap.values()).sort(
		(a, b) =>
			b.hit_count + b.fallback_count - (a.hit_count + a.fallback_count) ||
			b.domain_count - a.domain_count
	)

	const whitelistTotal = DIRECT_DOMAINS.length
	const activeWhitelistCount = domains.filter(
		(d) => d.in_whitelist && d.total_activity > 0
	).length
	const unusedWhitelistCount = domains.filter(
		(d) => d.in_whitelist && d.total_activity === 0
	).length
	const unlistedCount = domains.filter((d) => d.status === 'unlisted').length

	return {
		summary: {
			whitelist_total: whitelistTotal,
			whitelist_limit: 200,
			active_whitelist_count: activeWhitelistCount,
			unused_whitelist_count: unusedWhitelistCount,
			unlisted_count: unlistedCount,
			total_hits: totalHits,
			total_fallbacks: totalFallbacks,
			generated_at: getBeijingTimestamp()
		},
		platforms,
		patterns,
		domains
	}
}

module.exports = {
	recordParsedDomainsAsync,
	recordFallbackDomainHitAsync,
	getDomainStatsReport
}
