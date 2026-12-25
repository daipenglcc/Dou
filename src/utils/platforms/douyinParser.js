const axios = require('axios')
const { resolveRedirectUrl } = require('../resolveRedirect')
const { isEdgeFetchEnabled, edgeFetchText } = require('../edgeFetch')
const { extractHostname, isDirectDomain } = require('../directDomains')

// 区域单线运营商节点（如 ctlcdn.cn 的 v95-xxx / v5-se-xxx）跨网回源慢且偶发 302，优先让位给全网 BGP 白名单节点
const REGIONAL_SINGLE_LINE_HOST_PATTERN = /^(?:v95-|v\d+-se-)/i
// 中转播放接口（非直接 CDN 资源地址，会触发二次 302 跳转），降级为最后兜底
const REDIRECT_RELAY_HOST_PATTERN = /(?:^|\.)amemv\.com$/i

/**
 * 从抖音视频候选地址列表中优选最稳定的直连 CDN 地址：
 * 1. 白名单内的全网 BGP 节点（如 v5/v11/v26-default.365yg.com、v3-dy-o.zjcdn.com）
 * 2. 白名单内的其余节点（如 v95-* 区域单线节点）
 * 3. 非 amemv.com 中转接口的直接 CDN 地址
 * 4. 其余兜底地址
 */
function pickBestDouyinVideoUrl(urlList) {
	if (!Array.isArray(urlList) || urlList.length === 0) return ''
	let bestUrl = ''
	let bestScore = -1
	for (const raw of urlList) {
		if (!raw) continue
		const candidate = String(raw).replace('playwm', 'play')
		const host = extractHostname(candidate)
		let score = 0
		if (host && !REDIRECT_RELAY_HOST_PATTERN.test(host)) {
			if (isDirectDomain(host)) {
				score = REGIONAL_SINGLE_LINE_HOST_PATTERN.test(host) ? 2 : 3
			} else {
				score = 1
			}
		}
		if (score > bestScore) {
			bestScore = score
			bestUrl = candidate
			if (bestScore === 3) break
		}
	}
	return bestUrl
}

/**
 * 从抖音图片/封面候选地址列表中优先选择命中直连白名单的地址
 */
function pickBestDouyinImageUrl(urlList) {
	if (!Array.isArray(urlList) || urlList.length === 0) return ''
	const normalized = urlList.filter(Boolean).map((u) => String(u).replace('playwm', 'play'))
	if (normalized.length === 0) return ''
	const directHit = normalized.find((u) => isDirectDomain(u))
	return directHit || normalized[0]
}

// 蜘蛛 User-Agent 池（用于绕过抖音 Web WAF 验证，兼容海外 Vercel 与国内节点）
const GOOGLEBOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const SPIDER_UA =
	'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'
const BINGBOT_UA = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'
const SOGOU_UA = 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)'
const SPIDER360_UA =
	'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/50.0.2661.102 Safari/537.36; 360Spider'
const MOBILE_UA =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'

// 默认请求 Cookie 提升在线服务器云 IP 穿透成功率
const DEFAULT_COOKIE = 's_v_web_id=verify_la123; msToken=123456'

/**
 * 抖音平台解析器
 */
class DouyinParser {
	/**
	 * 解析抖音分享链接 (支持视频与图文/图集作品)
	 * @param {string} shareUrl - 抖音分享链接
	 * @returns {Object} 抖音视频/图集信息
	 */
	async parseUrl(shareUrl) {
		console.log('[DouyinParser] 开始解析链接:', shareUrl)

		// 1. 若输入链接尚未包含作品 ID，仅通过 302 Location 轻量解析短链（命中作品 ID 即停，不下载落地页 HTML）
		const hasDouyinId = (url) =>
			/(?:video|note|slides|share\/video|share\/note)\/\d+/.test(url) ||
			/(?:modal_id|aweme_id)=\d+/.test(url)
		let realUrl = shareUrl
		if (!hasDouyinId(shareUrl)) {
			realUrl = await resolveRedirectUrl(
				shareUrl,
				{ 'User-Agent': MOBILE_UA },
				3,
				hasDouyinId
			)
		}
		console.log('[DouyinParser] 重定向后的真实链接:', realUrl)

		// 2. 提取作品 ID 并初始化作品类型标识
		let isNoteUrl = realUrl.includes('/note/')
		let videoId = null
		const idMatch = realUrl.match(/(?:video|note|slides|share\/video|share\/note)\/(\d+)/)
		if (idMatch) {
			videoId = idMatch[1]
		} else {
			const paramMatch = realUrl.match(/(?:modal_id|aweme_id)=(\d+)/)
			if (paramMatch) {
				videoId = paramMatch[1]
			} else {
				const candidate = realUrl.split('?')[0].split('/').filter(Boolean).pop()
				if (/^\d+$/.test(candidate)) {
					videoId = candidate
				}
			}
		}

		if (!videoId) {
			console.error('[DouyinParser] 无法从 URL 中提取作品 ID:', realUrl)
			throw new Error(`无法提取抖音作品 ID: ${realUrl}`)
		}
		console.log(
			`[DouyinParser] 成功提取作品 ID: ${videoId}, 初始类型标识: ${
				isNoteUrl ? 'note(图文)' : 'video(视频)'
			}`
		)

		let data = null

		// 3. 图文作品优先直接走 Web JSON-LD（避免白跑必 403/空数据的策略 B、C，提速 2~3 秒）
		if (isNoteUrl) {
			const noteResult = await this.tryParseJsonLd(videoId, ['note'])
			if (noteResult) return noteResult
		}

		// 4. 策略 A: 请求 iesdouyin slidesinfo 接口 (免 Cookie / 免签名，直接返回完整 aweme_details；图文 JSON-LD 失败时也可作为兜底)
		if (!data) {
			const slidesApiUrl = `https://www.iesdouyin.com/web/api/v2/aweme/slidesinfo/?aweme_ids=%5B${videoId}%5D&request_source=1`
			console.log('[DouyinParser] 尝试策略 A: 请求 slidesinfo API:', slidesApiUrl)

			try {
				const slidesResp = await axios.get(slidesApiUrl, {
					headers: {
						'User-Agent': MOBILE_UA,
						Referer: `https://www.iesdouyin.com/share/video/${videoId}/`
					},
					timeout: 8000
				})
				const details = slidesResp.data?.aweme_details
				if (Array.isArray(details) && details.length > 0 && details[0]) {
					console.log('[DouyinParser] 策略 A 成功获取到 aweme_details[0]')
					data = details[0]
				} else {
					const filterInfo = slidesResp.data?.filter_list?.[0]
					console.log(
						`[DouyinParser] 策略 A 未返回 aweme_details, filter_list:`,
						filterInfo || 'none'
					)
				}
			} catch (slidesErr) {
				console.error('[DouyinParser] 策略 A 请求异常:', slidesErr.message)
			}
		}

		// 5. 策略 B: 兜底尝试 douyin.com Web JSON-LD（处理未带 /note/ 标识但实际是图文的作品）
		if (!data && !isNoteUrl) {
			const ldResult = await this.tryParseJsonLd(videoId, ['note', 'video'])
			if (ldResult) return ldResult
		}

		// 6. 策略 C: 请求 aweme/detail API（历史兜底）
		if (!data) {
			const detailApiUrl = `https://www.douyin.com/aweme/v1/web/aweme/detail/?aweme_id=${videoId}&aid=6383&device_platform=webapp`
			console.log('[DouyinParser] 尝试策略 C: 请求 detail API:', detailApiUrl)

			try {
				const apiResp = await axios.get(detailApiUrl, {
					headers: {
						'User-Agent': SPIDER_UA,
						Referer: 'https://www.douyin.com/',
						Cookie: `${DEFAULT_COOKIE}; tt_webid=${videoId}`
					},
					timeout: 6000
				})
				if (apiResp.data && apiResp.data.aweme_detail) {
					console.log('[DouyinParser] 策略 C 成功获取到 aweme_detail 对象')
					data = apiResp.data.aweme_detail
				} else {
					const filterReason = apiResp.data?.filter_detail?.filter_reason || ''
					console.log(
						`[DouyinParser] 策略 C API 未直接返回 aweme_detail, filter_reason: "${filterReason}"`
					)
					if (filterReason === 'images_base') {
						isNoteUrl = true
					}
				}
			} catch (apiErr) {
				console.error('[DouyinParser] 策略 C 请求异常:', apiErr.message)
			}
		}

		// 7. 策略 D: 尝试请求 iesdouyin 的 H5 Share 页面提取 _ROUTER_DATA（历史兜底）
		if (!data) {
			const pathsToTry = isNoteUrl ? ['note', 'video'] : ['video', 'note']
			for (const pathType of pathsToTry) {
				const shareHtmlUrl = `https://www.iesdouyin.com/share/${pathType}/${videoId}`
				console.log(`[DouyinParser] 尝试策略 D (${pathType} 路径: ${shareHtmlUrl})...`)

				try {
					const resp = await axios.get(shareHtmlUrl, {
						headers: {
							'User-Agent': MOBILE_UA,
							Cookie: `${DEFAULT_COOKIE}; tt_webid=${videoId}`
						},
						timeout: 6000
					})
					const html = resp.data || ''
					const regex = /window\._ROUTER_DATA\s*=\s*(.*?)<\/script>/s
					const match = regex.exec(html)

					if (match) {
						const jsonData = JSON.parse(match[1].trim())
						const loaderData = jsonData.loaderData || {}

						let originalInfo
						if (loaderData['note_(id)/page']) {
							originalInfo = loaderData['note_(id)/page'].videoInfoRes
						} else if (loaderData['video_(id)/page']) {
							originalInfo = loaderData['video_(id)/page'].videoInfoRes
						} else {
							const pageKey = Object.keys(loaderData).find(
								(k) => loaderData[k] && loaderData[k].videoInfoRes
							)
							if (pageKey) originalInfo = loaderData[pageKey].videoInfoRes
						}

						if (
							originalInfo &&
							Array.isArray(originalInfo.item_list) &&
							originalInfo.item_list.length > 0
						) {
							data = originalInfo.item_list[0]
							console.log(
								`[DouyinParser] 策略 D (${pathType}) 成功提取到 item_list[0]`
							)
							break
						}
					}
				} catch (bErr) {
					console.log(`[DouyinParser] 策略 D (${pathType}) 提取失败:`, bErr.message)
				}
			}
		}

		if (!data) {
			console.error(`[DouyinParser] 所有策略均未获取到有效数据 (videoId: ${videoId})`)
			throw new Error(`未能找到抖音作品数据 (videoId: ${videoId})`)
		}

		// 格式化处理策略 A/B 得到的标准原始对象
		delete data.cha_list
		delete data.risk_infos
		delete data.mix_info
		delete data.music

		console.log('[DouyinParser] 提取的原始作品字段 keys:', Object.keys(data))
		const aweme_type = data.aweme_type
		console.log('[DouyinParser] aweme_type:', aweme_type)

		const isImage =
			isNoteUrl ||
			aweme_type === 2 ||
			aweme_type === 68 ||
			(Array.isArray(data.images) && data.images.length > 0)

		let videoUrl = ''
		let coverImg = []
		let allImg = []

		if (isImage) {
			// 图集 / 图文（优先挑选命中直连白名单的 CDN 地址）
			allImg = (data.images || [])
				.map((img) => pickBestDouyinImageUrl(img.url_list))
				.filter(Boolean)

			const bestCover = pickBestDouyinImageUrl(data.video?.cover?.url_list)
			if (bestCover) {
				coverImg = [bestCover]
			} else if (allImg.length > 0) {
				coverImg = [allImg[0]]
			}
			console.log('[DouyinParser] 解析类型为图集, 图片数量:', allImg.length)
		} else {
			// 普通视频（优先挑选白名单内全网 BGP 节点，减少区域单线节点跨网超时与 302 降级）
			videoUrl = pickBestDouyinVideoUrl(data.video?.play_addr?.url_list)
			const bestCover = pickBestDouyinImageUrl(data.video?.cover?.url_list)
			if (bestCover) {
				coverImg = [bestCover]
			}
			console.log(
				'[DouyinParser] 解析类型为视频, videoUrl 状态:',
				!!videoUrl,
				videoUrl ? `host=${extractHostname(videoUrl)}` : ''
			)
		}

		let desc = data.desc || `douyin_${videoId}`
		desc = desc.replace(/[\\/:*?"<>|]/g, '_')

		const authorObj = data.author || {}
		const authorId = authorObj.short_id || authorObj.unique_id || authorObj.uid || ''
		const nickname = authorObj.nickname || '未知用户'

		let avatar = ''
		if (
			authorObj.avatar_thumb &&
			authorObj.avatar_thumb.url_list &&
			authorObj.avatar_thumb.url_list[0]
		) {
			avatar = authorObj.avatar_thumb.url_list[0].replace(
				/\/aweme\/\d+x\d+\//,
				'/aweme/720x720/'
			)
		}

		const stats = data.statistics || {}
		const videoDataSize =
			!isImage && data.video?.play_addr?.data_size
				? parseInt(data.video.play_addr.data_size, 10)
				: null

		const parsedResult = {
			// 作品信息
			project: {
				project_id: data.aweme_id || videoId,
				title: desc,
				desc: '',
				type: isImage ? 'image' : 'video',
				cover: coverImg[0] || '',
				url_list: isImage ? allImg : videoUrl ? [videoUrl] : [],
				...(videoDataSize ? { size_list: [videoDataSize] } : {})
			},
			// 作者信息
			author: {
				author_id: authorId,
				nickname: nickname,
				avatar: avatar
			},
			// 统计信息
			statistics: {
				digg_count: stats.digg_count || 0,
				comment_count: stats.comment_count || 0,
				share_count: stats.share_count || 0,
				collect_count: stats.collect_count || 0
			},
			platform: 'douyin'
		}

		if (parsedResult.project.url_list.length === 0) {
			throw new Error(`未能提取到抖音媒体资源地址 (videoId: ${videoId})`)
		}

		console.log('[DouyinParser] 解析完成:', parsedResult.project.title)
		return parsedResult
	}

	/**
	 * 从 iesdouyin.com / douyin.com 双域名提取 schema.org JSON-LD 图文数据
	 * 分批并发竞速（5 蜘蛛 UA × 2 域名 × 双出口 IP 池：Vercel 直连 + Cloudflare 边缘中继），提升云端 IP 穿透率
	 */
	async tryParseJsonLd(videoId, pathsToTry = ['note', 'video']) {
		const fetchOne = async (webUrl, name, ua, viaEdge = false) => {
			const resp = viaEdge
				? await edgeFetchText(webUrl, {
						headers: { 'User-Agent': ua },
						timeoutMs: 7000
					})
				: await axios.get(webUrl, {
						headers: { 'User-Agent': ua },
						timeout: 7000,
						validateStatus: () => true
					})
			const html = typeof resp.data === 'string' ? resp.data : ''
			const jsonLdMatch = html.match(
				/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi
			)

			if (!jsonLdMatch) {
				console.log(
					`[DouyinParser] JSON-LD (${name}) 无 ld+json, status=${resp.status}, len=${html.length}`
				)
				throw new Error('no ld+json')
			}

			for (const m of jsonLdMatch) {
				const content = m
					.replace(/<script[^>]*>/, '')
					.replace(/<\/script>/, '')
					.trim()
				try {
					const ldObj = JSON.parse(content)
					if (ldObj['@type'] === 'article' || ldObj.image || ldObj.headline) {
						const images = (
							Array.isArray(ldObj.image) ? ldObj.image : [ldObj.image]
						).filter(Boolean)

						if (images.length === 0) continue

						const authorObj = ldObj.author || {}
						let diggCount = 0
						let shareCount = 0
						if (Array.isArray(ldObj.interactionStatistic)) {
							ldObj.interactionStatistic.forEach((item) => {
								const type = item.interactionType?.['@type'] || ''
								const count = item.userInteractionCount || 0
								if (type.includes('Like')) diggCount = count
								else if (type.includes('Share') || type.includes('Repost'))
									shareCount = count
							})
						}

						const title = (
							ldObj.headline ||
							ldObj.description ||
							`douyin_${videoId}`
						).replace(/[\\/:*?"<>|]/g, '_')

						const resultObj = {
							project: {
								project_id: videoId,
								title,
								desc: '',
								type: 'image',
								cover: images[0] || '',
								url_list: images
							},
							author: {
								author_id: authorObj.url ? authorObj.url.split('/').pop() : '',
								nickname: authorObj.name || '未知用户',
								avatar: authorObj.image || ''
							},
							statistics: {
								digg_count: diggCount,
								comment_count: ldObj.commentCount || 0,
								share_count: shareCount,
								collect_count: ldObj.collectCount || 0
							},
							platform: 'douyin'
						}

						console.log(
							`[DouyinParser] JSON-LD (${name}) 解析完成: ${resultObj.project.title} (${images.length} 张图)`
						)
						return resultObj
					}
				} catch {
					// 忽略单个 JSON 解析异常
				}
			}
			throw new Error('empty images')
		}

		const useEdge = isEdgeFetchEnabled()

		for (const pathType of pathsToTry) {
			const iesUrl = `https://www.iesdouyin.com/share/${pathType}/${videoId}/`
			const wwwUrl = `https://www.douyin.com/${pathType}/${videoId}`
			const batches = [
				[
					[iesUrl, `${pathType}/ies/Googlebot`, GOOGLEBOT_UA, false],
					[wwwUrl, `${pathType}/www/Baiduspider`, SPIDER_UA, false]
				],
				...(useEdge
					? [
							[
								[iesUrl, `${pathType}/edge/ies/Googlebot`, GOOGLEBOT_UA, true],
								[wwwUrl, `${pathType}/edge/www/Baiduspider`, SPIDER_UA, true],
								[iesUrl, `${pathType}/edge/ies/Bingbot`, BINGBOT_UA, true]
							]
						]
					: []),
				[
					[iesUrl, `${pathType}/ies/Sogou`, SOGOU_UA, false],
					[wwwUrl, `${pathType}/www/360Spider`, SPIDER360_UA, false],
					[iesUrl, `${pathType}/ies/Bingbot`, BINGBOT_UA, false]
				]
			]

			for (const batch of batches) {
				try {
					return await Promise.any(
						batch.map(([u, n, ua, viaEdge]) => fetchOne(u, n, ua, viaEdge))
					)
				} catch {
					// 当前批次全部被拦，切换下一批次
				}
			}
		}
		return null
	}
}

module.exports = DouyinParser
