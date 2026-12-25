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
 * 异步记录已配置白名单域名的真实主媒体碰撞次数（同一次解析同一域名去重只记 1 次）
 * - 仅统计 url_list 主下载资源（不混入视频封面 cover）
 * - 仅统计已配置在 DIRECT_DOMAINS 中的域名（未收录新域名由邮件告警负责，不混入碰撞表）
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
		if (!host || !isDirectDomain(host) || isAlwaysProxyHost(host, platform)) continue
		if (!hostMap.has(host)) {
			// 优先按域名本身反推所属平台（防止头条同步抖音作品时把 douyinpic.com 错归到头条）
			const hostPlatform = inferPlatformFromHost(host)
			hostMap.set(host, {
				host,
				platform: hostPlatform !== 'unknown' ? hostPlatform : platform,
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
 * 异步累加代理降级次数（供 healthCheck 底层审计记录，不参与白名单碰撞统计展示）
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
 * 聚合全部已配置白名单域名的碰撞次数、全站/平台占比、闲置天数与命名规律
 * 只面向 DIRECT_DOMAINS 白名单（不混入未收录域名与 B 站必走代理域名）
 */
async function getDomainStatsReport() {
	const hitRes = await dbQuery(`
		SELECT host, platform, media_type, hit_count, first_seen_at, last_seen_at
		FROM domain_hit_stats
	`)

	const dbRowsByHost = new Map()
	for (const row of hitRes?.rows || []) {
		const host = extractHostname(row.host)
		if (host) dbRowsByHost.set(host, row)
	}

	// 仅以当前白名单 DIRECT_DOMAINS 为全集统计每个已配置域名的碰撞表现
	const rawList = []
	const seen = new Set()
	for (const wlHost of DIRECT_DOMAINS) {
		const host = extractHostname(wlHost)
		if (!host || seen.has(host)) continue
		seen.add(host)

		const row = dbRowsByHost.get(host)
		const hitCount = Number(row?.hit_count) || 0
		// 优先按域名后缀本身归属平台，避免历史脏数据把 douyinpic.com 错算到今日头条
		const inferredPlatform = inferPlatformFromHost(host)
		const platform =
			inferredPlatform !== 'unknown'
				? inferredPlatform
				: row?.platform && row.platform !== 'unknown'
					? row.platform
					: 'unknown'
		const mediaType =
			row?.media_type && row.media_type !== 'unknown'
				? row.media_type
				: inferMediaTypeFromUrl(host, '')

		rawList.push({
			host,
			platform,
			media_type: mediaType,
			hit_count: hitCount,
			first_seen_at: hitCount > 0 ? row?.first_seen_at || '' : '',
			last_seen_at: hitCount > 0 ? row?.last_seen_at || '' : ''
		})
	}

	const totalHits = rawList.reduce((acc, item) => acc + item.hit_count, 0)

	const platformHitTotals = new Map()
	for (const item of rawList) {
		const pKey = item.platform || 'unknown'
		platformHitTotals.set(pKey, (platformHitTotals.get(pKey) || 0) + item.hit_count)
	}

	const generatedAt = getBeijingTimestamp()
	const todayDateKey = getBeijingDateKeyFromStr(generatedAt)

	const domains = rawList
		.map((item) => {
			const meta = getPlatformMeta(item.platform)
			const platformTotalHits = platformHitTotals.get(item.platform || 'unknown') || 0
			return {
				...item,
				platform_name: meta.name || item.platform,
				suffix: getRootSuffix(item.host),
				pattern: getHostPattern(item.host),
				hit_ratio:
					totalHits > 0 ? Number(((item.hit_count / totalHits) * 100).toFixed(1)) : 0,
				platform_hit_ratio:
					platformTotalHits > 0
						? Number(((item.hit_count / platformTotalHits) * 100).toFixed(1))
						: 0,
				idle_days:
					item.hit_count > 0 ? calcIdleDays(item.last_seen_at, todayDateKey) : null,
				status: item.hit_count > 0 ? 'hit' : 'unhit'
			}
		})
		.sort((a, b) => {
			if (b.hit_count !== a.hit_count) return b.hit_count - a.hit_count
			return a.host.localeCompare(b.host)
		})

	const platformMap = new Map()
	const patternMap = new Map()

	for (const d of domains) {
		const pKey = d.platform || 'unknown'
		if (!platformMap.has(pKey)) {
			platformMap.set(pKey, {
				platform: pKey,
				platform_name: d.platform_name,
				whitelist_count: 0,
				hit_domain_count: 0,
				unhit_domain_count: 0,
				hit_count: 0
			})
		}
		const pStat = platformMap.get(pKey)
		pStat.whitelist_count += 1
		if (d.status === 'hit') pStat.hit_domain_count += 1
		else pStat.unhit_domain_count += 1
		pStat.hit_count += d.hit_count

		if (!patternMap.has(d.pattern)) {
			patternMap.set(d.pattern, {
				pattern: d.pattern,
				suffix: d.suffix,
				domain_count: 0,
				hit_domain_count: 0,
				unhit_domain_count: 0,
				hit_count: 0
			})
		}
		const pat = patternMap.get(d.pattern)
		pat.domain_count += 1
		if (d.status === 'hit') pat.hit_domain_count += 1
		else pat.unhit_domain_count += 1
		pat.hit_count += d.hit_count
	}

	const platforms = Array.from(platformMap.values())
		.map((p) => ({
			...p,
			hit_ratio: totalHits > 0 ? Number(((p.hit_count / totalHits) * 100).toFixed(1)) : 0
		}))
		.sort((a, b) => {
			// 把「其他」固定排在最后，其余按碰撞次数倒序
			if (a.platform === 'unknown' && b.platform !== 'unknown') return 1
			if (b.platform === 'unknown' && a.platform !== 'unknown') return -1
			return b.hit_count - a.hit_count || b.whitelist_count - a.whitelist_count
		})

	const patterns = Array.from(patternMap.values())
		.map((pat) => ({
			...pat,
			hit_ratio: totalHits > 0 ? Number(((pat.hit_count / totalHits) * 100).toFixed(1)) : 0
		}))
		.sort((a, b) => b.hit_count - a.hit_count || b.domain_count - a.domain_count)

	const whitelistTotal = domains.length
	const hitDomainCount = domains.filter((d) => d.status === 'hit').length
	const unhitDomainCount = whitelistTotal - hitDomainCount

	return {
		summary: {
			whitelist_total: whitelistTotal,
			whitelist_limit: 200,
			hit_domain_count: hitDomainCount,
			unhit_domain_count: unhitDomainCount,
			total_hits: totalHits,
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
