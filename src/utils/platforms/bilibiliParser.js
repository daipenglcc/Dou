const axios = require('axios')
const { getRandomUA } = require('../userAgents')
const { resolveRedirectUrl } = require('../resolveRedirect')

/**
 * 哔哩哔哩平台解析器
 */
class BilibiliParser {
	/**
	 * 解析B站分享链接
	 * @param {string} shareUrl - B站分享链接
	 * @returns {Object} B站视频信息
	 */
	async parseUrl(shareUrl) {
		console.log('开始解析B站链接:', shareUrl)

		// 第一步：若链接尚未包含 BV ID，仅通过 302 Location 轻量解析短链（拿到 BV 号即停，不下载落地页 HTML）
		const hasBvid = (url) => /(?:\/video\/|[?&]bvid=|b23\.tv\/)(BV[a-zA-Z0-9]+)/.test(url)
		let finalUrl = shareUrl
		if (!hasBvid(shareUrl)) {
			finalUrl = await resolveRedirectUrl(
				shareUrl,
				{ 'User-Agent': getRandomUA() },
				3,
				hasBvid
			)
		}
		console.log('最终链接:', finalUrl)

		// 第二步：提取 BV id
		// 支持格式：/video/BVxxx 或 b23.tv/BVxxx 或 bvid=BVxxx
		const bvMatch =
			finalUrl.match(/\/video\/(BV[a-zA-Z0-9]+)/) ||
			finalUrl.match(/b23\.tv\/(BV[a-zA-Z0-9]+)/) ||
			finalUrl.match(/[?&]bvid=(BV[a-zA-Z0-9]+)/)
		if (!bvMatch) {
			throw new Error('无法从链接中提取视频ID')
		}
		const bvid = bvMatch[1]
		console.log('提取到的BV ID:', bvid)

		// 第三步：多级元数据抓取（策略 1：轻量官方 JSON API → 策略 2：原移动端页面 HTML __INITIAL_STATE__ 兜底）
		let viewInfo = null
		let upInfo = null

		viewInfo = await this.fetchViewApi(bvid)
		if (!viewInfo) {
			const htmlRes = await this.fetchMobileHtmlView(bvid)
			viewInfo = htmlRes.viewInfo
			upInfo = htmlRes.upInfo
		}

		if (!viewInfo) {
			throw new Error('未找到视频数据')
		}

		console.log('获取到视频数据:', viewInfo.title)

		// 第四步：获取视频播放地址及精确文件大小（优先直接复用 durl.size，免去二次 HEAD 撞 403）
		const firstPage = viewInfo.pages?.[0] || {}
		const aid = viewInfo.aid
		const cid = firstPage.cid || viewInfo.cid
		const { urls: videoUrls, sizes: videoSizes } = await this.fetchVideoUrls(aid, cid)
		console.log('获取到视频地址数:', videoUrls.length)

		return this.parseVideoData(viewInfo, upInfo, videoUrls, videoSizes)
	}

	/**
	 * 策略 1：通过 B 站官方轻量 JSON 接口获取视频元数据（体积小、速度快）
	 */
	async fetchViewApi(bvid) {
		try {
			const resp = await axios.get('https://api.bilibili.com/x/web-interface/view', {
				params: { bvid },
				headers: {
					'User-Agent': getRandomUA(),
					Referer: 'https://www.bilibili.com/'
				},
				timeout: 8000
			})
			if (resp.data?.code === 0 && resp.data?.data?.aid) {
				return resp.data.data
			}
			console.warn('[BilibiliParser] view API 返回异常，准备降级 HTML:', resp.data?.code)
		} catch (err) {
			console.warn('[BilibiliParser] view API 请求失败，准备降级 HTML:', err.message)
		}
		return null
	}

	/**
	 * 策略 2（历史兜底）：抓取移动端页面 HTML 并提取 window.__INITIAL_STATE__
	 */
	async fetchMobileHtmlView(bvid) {
		const mobileUrl = `https://m.bilibili.com/video/${bvid}`
		const pageResp = await axios.get(mobileUrl, {
			headers: {
				'User-Agent': getRandomUA(),
				Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
				'Accept-Language': 'zh-CN,zh;q=0.8,zh-TW;q=0.7,zh-HK;q=0.5,en-US;q=0.3,en;q=0.2'
			},
			timeout: 15000
		})

		const html = pageResp.data
		const stateStart = html.indexOf('__INITIAL_STATE__')
		if (stateStart === -1) {
			throw new Error('无法从页面中提取数据')
		}

		const jsonStart = html.indexOf('{', stateStart)
		let depth = 0
		let jsonEnd = jsonStart
		for (let i = jsonStart; i < html.length; i++) {
			if (html[i] === '{') depth++
			else if (html[i] === '}') {
				depth--
				if (depth === 0) {
					jsonEnd = i + 1
					break
				}
			}
		}

		if (jsonEnd <= jsonStart) {
			throw new Error('无法定位页面数据边界')
		}

		let jsonStr = html.slice(jsonStart, jsonEnd).trim()
		if (jsonStr.endsWith(';')) {
			jsonStr = jsonStr.slice(0, -1)
		}

		let jsonData
		try {
			jsonData = JSON.parse(jsonStr)
		} catch (parseError) {
			console.error('JSON解析失败:', parseError.message)
			throw new Error('页面数据解析失败')
		}

		return {
			viewInfo: jsonData.video?.viewInfo || null,
			upInfo: jsonData.video?.upInfo || null
		}
	}

	/**
	 * 通过B站视频流API获取实际播放地址与大小
	 * @param {number} aid - 视频aid
	 * @param {number} cid - 视频cid
	 * @returns {Promise<{urls: string[], sizes: Array<number|null>}>} 视频直链与体积数组
	 */
	async fetchVideoUrls(aid, cid) {
		const qualities = [80, 64, 32, 16]
		const baseUrl = 'https://api.bilibili.com/x/player/playurl'

		for (const qn of qualities) {
			try {
				const resp = await axios.get(baseUrl, {
					params: {
						avid: aid,
						cid,
						qn,
						fnval: 0,
						fnver: 0,
						platform: 'html5'
					},
					headers: {
						'User-Agent': getRandomUA(),
						Referer: 'https://www.bilibili.com'
					},
					timeout: 10000
				})

				const data = resp.data
				if (data.code !== 0 || !data.data) continue

				// durl 模式：直接包含视频 URL 与字节大小
				if (data.data.durl?.length) {
					return {
						urls: data.data.durl.map((d) => d.url),
						sizes: data.data.durl.map((d) =>
							typeof d.size === 'number' && d.size > 0 ? d.size : null
						)
					}
				}

				// dash 模式：合并视频+音频最高码率流
				if (data.data.dash?.video?.length) {
					const video = data.data.dash.video[0]
					const audio = data.data.dash.audio?.[0]
					const urls = [video.base_url || video.backup_url?.[0]]
					if (audio?.base_url) urls.push(audio.base_url)
					return { urls: urls.filter(Boolean), sizes: [] }
				}
			} catch (e) {
				continue
			}
		}

		return { urls: [], sizes: [] }
	}

	/**
	 * 解析B站视频数据为统一格式
	 */
	parseVideoData(viewInfo, upInfo, videoUrls = [], videoSizes = []) {
		const title = viewInfo.title || `bilibili_${viewInfo.bvid}`
		const cleanTitle = title.replace(/[\\/:*?"<>|]/g, '_')

		// 封面图
		const cover = viewInfo.pic || ''

		// 作者信息（owner 和 upInfo 两个来源）
		const owner = viewInfo.owner || {}
		const upCard = upInfo?.card || {}
		const author = {
			author_id: owner.mid ? String(owner.mid) : String(upCard.mid || ''),
			nickname: owner.name || upCard.name || '未知用户',
			avatar: owner.face || upCard.face || ''
		}

		// 统计信息
		const stat = viewInfo.stat || {}
		const statistics = {
			digg_count: stat.like || 0,
			comment_count: stat.reply || 0,
			share_count: stat.share || 0,
			collect_count: stat.favorite || 0
		}

		const pageCount = viewInfo.videos || 1
		const firstPage = viewInfo.pages?.[0] || {}
		const hasValidSizes =
			Array.isArray(videoSizes) && videoSizes.some((s) => typeof s === 'number' && s > 0)

		return {
			project: {
				project_id: viewInfo.bvid,
				title: cleanTitle,
				desc: viewInfo.desc || '',
				type: 'video',
				cover: cover,
				url_list: videoUrls,
				...(hasValidSizes ? { size_list: videoSizes } : {}),
				aid: viewInfo.aid,
				cid: firstPage.cid || viewInfo.cid,
				duration: viewInfo.duration,
				page_count: pageCount
			},
			author,
			statistics,
			platform: 'bilibili'
		}
	}
}

module.exports = BilibiliParser
