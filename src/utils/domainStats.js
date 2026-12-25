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

function getBeijingDateKeyFromStr(tsStr) {
	if (!tsStr) return ''
	const m = String(tsStr).match(/^(\d{4}-\d{2}-\d{2})/)
	return m ? m[1] : ''
}

function calcIdleDays(lastSeenAt, todayDateKey) {
	const seenDateKey = getBeijingDateKeyFromStr(lastSeenAt)
	if (!seenDateKey || !todayDateKey) return null
	const seenMs = Date.parse(`${seenDateKey}T00:00:00Z`)
	const todayMs = Date.parse(`${todayDateKey}T00:00:00Z`)
	if (!Number.isFinite(seenMs) || !Number.isFinite(todayMs)) return null
	return Math.max(0, Math.floor((todayMs - seenMs) / (24 * 3600 * 1000)))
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
	if (/^v\d+-x\.toutiaovod\.com$/.test(h)) return 'v{N}-x.toutiaovod.com'
	if (/^v\d+-[a-z0-9-]+\.toutiaovod\.com$/.test(h)) return 'v{N}-{节点}.toutiaovod.com'
	if (/^v\d+\.toutiaovod\.com$/.test(h)) return 'v{N}.toutiaovod.com'
	if (/^p\d+-pc-sign\.douyinpic\.com$/.test(h)) return 'p{N}-pc-sign.douyinpic.com'
	if (/^p\d+-sign\.douyinpic\.com$/.test(h)) return 'p{N}-sign.douyinpic.com'
	if (/^p\d+-[a-z0-9-]+-sign\.douyinpic\.com$/.test(h)) return 'p{N}-{节点}-sign.douyinpic.com'
	if (/^sns-video-[a-z0-9]+\.xhscdn\.com$/.test(h)) return 'sns-video-{节点}.xhscdn.com'
	if (/^sns-(?:img|webpic)-[a-z0-9]+\.xhscdn\.com$/.test(h))
		return 'sns-img/webpic-{节点}.xhscdn.com'
	if (/^sns-v\d+\.rednotecdn\.com$/.test(h)) return 'sns-v{N}.rednotecdn.com'
	if (/^p\d+\.a\.yximgs\.com$/.test(h)) return 'p{N}.a.yximgs.com'
	if (/^[a-z]+mov\d*\.a\.kwimgs\.com$/.test(h)) return '{节点}mov2.a.kwimgs.com'
	return `*.${getRootSuffix(h)}`
}

/**
 * 异步记录一次真实解析产出的主下载媒体 CDN 域名（同一次解析同一域名去重只记 1 次）
 * - 仅统计 url_list 主下载资源（不混入视频封面 cover，避免封面图域名稀释主榜与误报未收录）
 * - 自动排除 B 站等必然走代理的平台/域名（不占用微信 200 个直连白名单配额）
 */
function recordParsedDomainsAsync(videoInfo) {
	if (!videoInfo || !videoInfo.project) return
	const platform = videoInfo.platform || 'unknown'
	if (String(platform).toLowerCase() === 'bilibili') return

	const projectType = videoInfo.project.type || 'unknown'
	const urlList = Array.isArray(videoInfo.project.url_list) ? videoInfo.project.url_list : []

	const hostMap = new Map()
	for (const u of urlList) {
		const raw = String(u || '').trim()
		if (!raw || raw.includes('/api/proxyFile?url=')) continue
		const host = extractHostname(raw)
		if (!host || host === 'douyin.vues.cn' || host === 'download.vues.cn') continue
		if (isAlwaysProxyHost(host, platform)) continue
		if (!hostMap.has(host)) {
			hostMap.set(host, {
				host,
				platform: platform !== 'unknown' ? platform : inferPlatformFromHost(host),
				mediaType:
					projectType !== 'unknown' ? projectType : inferMediaTypeFromUrl(host, raw)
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
 * 异步累加代理降级次数（供 healthCheck.reportProxyFallbackDomain 底层审计记录，不参与碰撞频次排名）
 */
function recordFallbackDomainHitAsync({ host, platform = 'unknown', mediaType = 'unknown' }) {
	const resolvedHost = extractHostname(host)
	if (!resolvedHost || isAlwaysProxyHost(resolvedHost, platform)) return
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
 * 聚合全部直连白名单域名 + 真实解析碰撞次数、全站/平台内碰撞占比、闲置天数与命名规律
 * 纯聚焦「可配置白名单的碰撞频率与空置分析」，排除 B 站必走代理域名且不混入历史降级计数
 */
async function getDomainStatsReport() {
	const hitRes = await dbQuery(`
		SELECT host, platform, media_type, hit_count, first_seen_at, last_seen_at
		FROM domain_hit_stats
	`)

	const statsByHost = new Map()

	for (const row of hitRes?.rows || []) {
		const host = extractHostname(row.host)
		if (!host) continue
		const platform = row.platform || inferPlatformFromHost(host)
		if (isAlwaysProxyHost(host, platform)) continue

		const hitCount = Number(row.hit_count) || 0
		const inWhitelist = isDirectDomain(host)
		// 非白名单域名只有产生过真实解析碰撞才纳入「未收录待评估」列表（忽略仅因历史降级产生的 0 碰撞记录）
		if (!inWhitelist && hitCount === 0) continue

		statsByHost.set(host, {
			host,
			platform,
			media_type: row.media_type || inferMediaTypeFromUrl(host, ''),
			hit_count: hitCount,
			first_seen_at: hitCount > 0 ? row.first_seen_at || '' : '',
			last_seen_at: hitCount > 0 ? row.last_seen_at || '' : ''
		})
	}

	// 确保当前白名单中全部域名都出现在报表中（0 次碰撞的标记为 unused）
	for (const wlHost of DIRECT_DOMAINS) {
		const host = extractHostname(wlHost)
		if (!host || statsByHost.has(host)) continue
		statsByHost.set(host, {
			host,
			platform: inferPlatformFromHost(host),
			media_type: inferMediaTypeFromUrl(host, ''),
			hit_count: 0,
			first_seen_at: '',
			last_seen_at: ''
		})
	}

	const rawList = Array.from(statsByHost.values())
	const totalHits = rawList.reduce((acc, item) => acc + item.hit_count, 0)

	// 先统计各平台总碰撞次数，用于计算「平台内碰撞占比」
	const platformHitTotals = new Map()
	for (const item of rawList) {
		const pKey = item.platform || 'unknown'
		platformHitTotals.set(pKey, (platformHitTotals.get(pKey) || 0) + item.hit_count)
	}

	const generatedAt = getBeijingTimestamp()
	const todayDateKey = getBeijingDateKeyFromStr(generatedAt)

	const domains = rawList
		.map((item) => {
			const inWhitelist = isDirectDomain(item.host)
			const meta = getPlatformMeta(item.platform)
			const platformTotalHits = platformHitTotals.get(item.platform || 'unknown') || 0
			let status = 'unused'
			if (!inWhitelist) {
				status = 'unlisted'
			} else if (item.hit_count > 0) {
				status = 'active'
			}
			return {
				...item,
				platform_name: meta.name || item.platform,
				suffix: getRootSuffix(item.host),
				pattern: getHostPattern(item.host),
				in_whitelist: inWhitelist,
				hit_ratio:
					totalHits > 0 ? Number(((item.hit_count / totalHits) * 100).toFixed(1)) : 0,
				platform_hit_ratio:
					platformTotalHits > 0
						? Number(((item.hit_count / platformTotalHits) * 100).toFixed(1))
						: 0,
				idle_days:
					item.hit_count > 0 ? calcIdleDays(item.last_seen_at, todayDateKey) : null,
				status
			}
		})
		.sort((a, b) => {
			if (b.hit_count !== a.hit_count) return b.hit_count - a.hit_count
			if (a.status === 'unlisted' && b.status !== 'unlisted') return -1
			if (b.status === 'unlisted' && a.status !== 'unlisted') return 1
			return a.host.localeCompare(b.host)
		})

	// 按平台聚合 + 按命名规律聚合
	const platformMap = new Map()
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
				whitelist_hit_count: 0
			})
		}
		const pStat = platformMap.get(pKey)
		if (d.in_whitelist) {
			pStat.whitelist_count += 1
			pStat.whitelist_hit_count += d.hit_count
		}
		if (d.status === 'active') pStat.active_count += 1
		if (d.status === 'unused') pStat.unused_count += 1
		if (d.status === 'unlisted') pStat.unlisted_count += 1
		pStat.hit_count += d.hit_count

		if (!patternMap.has(d.pattern)) {
			patternMap.set(d.pattern, {
				pattern: d.pattern,
				suffix: d.suffix,
				domain_count: 0,
				active_domain_count: 0,
				unused_domain_count: 0,
				unlisted_domain_count: 0,
				hit_count: 0
			})
		}
		const pat = patternMap.get(d.pattern)
		pat.domain_count += 1
		if (d.status === 'active') pat.active_domain_count += 1
		if (d.status === 'unused') pat.unused_domain_count += 1
		if (d.status === 'unlisted') pat.unlisted_domain_count += 1
		pat.hit_count += d.hit_count
	}

	const platforms = Array.from(platformMap.values())
		.map((p) => ({
			...p,
			hit_ratio: totalHits > 0 ? Number(((p.hit_count / totalHits) * 100).toFixed(1)) : 0,
			coverage_rate:
				p.hit_count > 0
					? Number(((p.whitelist_hit_count / p.hit_count) * 100).toFixed(1))
					: 100
		}))
		.sort((a, b) => b.hit_count - a.hit_count || b.whitelist_count - a.whitelist_count)

	const patterns = Array.from(patternMap.values())
		.map((pat) => ({
			...pat,
			hit_ratio: totalHits > 0 ? Number(((pat.hit_count / totalHits) * 100).toFixed(1)) : 0
		}))
		.sort((a, b) => b.hit_count - a.hit_count || b.domain_count - a.domain_count)

	const whitelistTotal = DIRECT_DOMAINS.length
	const activeWhitelistCount = domains.filter((d) => d.status === 'active').length
	const unusedWhitelistCount = domains.filter((d) => d.status === 'unused').length
	const unlistedCount = domains.filter((d) => d.status === 'unlisted').length
	const whitelistHits = domains
		.filter((d) => d.in_whitelist)
		.reduce((acc, d) => acc + d.hit_count, 0)
	const whitelistCoverageRate =
		totalHits > 0 ? Number(((whitelistHits / totalHits) * 100).toFixed(1)) : 100

	return {
		summary: {
			whitelist_total: whitelistTotal,
			whitelist_limit: 200,
			active_whitelist_count: activeWhitelistCount,
			unused_whitelist_count: unusedWhitelistCount,
			unlisted_count: unlistedCount,
			total_hits: totalHits,
			whitelist_hits: whitelistHits,
			whitelist_coverage_rate: whitelistCoverageRate,
			generated_at: generatedAt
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
