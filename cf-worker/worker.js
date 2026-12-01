/**
 * Cloudflare Worker — 多平台高速解析 + 零缓冲流式下载统一服务（方案 A）
 *
 * 路由：
 *   GET  /health               健康检查
 *   GET  /api/examples         获取各平台示例链接
 *   POST /api/parse            解析分享链接（抖音/快手/头条/B站直解，风控自动回源主站）
 *   GET  /api/proxyFile        流式代理下载（支持 Range 分片、白名单防刷、无 6MB 限制）
 *   GET  /api/download-stream  流式下载视频（带自定义文件名）
 */

const FALLBACK_ORIGIN = 'https://douyin.vues.cn'

const MOBILE_UA =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'
const DESKTOP_UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const GOOGLEBOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const BAIDUSPIDER_UA =
	'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'
const BINGBOT_UA = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'
const SOGOU_UA = 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)'
const SPIDER360_UA =
	'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/50.0.2661.102 Safari/537.36; 360Spider'

// 允许代理的官方媒体 CDN 域名白名单（防滥用刷流量）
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

// 已知强防盗链（Referer 校验）必然走代理的域名特征
const ALWAYS_PROXY_HOST_PATTERN = /bilivideo\.|hdslb\.com|akamaized\.net|bilibili\.com/i

// 与 src/utils/directDomains.js 保持同步：经实测支持直连的精确 CDN 子域名白名单
const DIRECT_DOMAINS = [
	'v3-dy-o.zjcdn.com',
	'v11-default.365yg.com',
	'v26-default.365yg.com',
	'p3-pc-sign.douyinpic.com',
	'p9-pc-sign.douyinpic.com',
	'p26-sign.douyinpic.com',
	'p9-sign.douyinpic.com',
	'sns-video-v6.xhscdn.com',
	'sns-webpic-qc.xhscdn.com',
	'txmov2.a.kwimgs.com',
	'p2.a.yximgs.com',
	'p4.a.yximgs.com',
	'p23.a.yximgs.com'
]

const DIRECT_DOMAIN_SET = new Set(DIRECT_DOMAINS.map((d) => d.toLowerCase()))
const WORKER_REPORTED_FALLBACK_HOSTS = new Set()

// 与 src/utils/directDomains.js 保持同步：单文件下载大小限制（MB，支持环境变量 MAX_DOWNLOAD_SIZE_MB 覆盖，0 表示不限制）
const DEFAULT_MAX_DOWNLOAD_SIZE_MB = 50

function getDownloadConfig(env) {
	let maxMB = DEFAULT_MAX_DOWNLOAD_SIZE_MB
	const envVal = env?.MAX_DOWNLOAD_SIZE_MB
	if (envVal !== undefined && envVal !== '') {
		const parsed = Number(envVal)
		if (!Number.isNaN(parsed) && parsed >= 0) {
			maxMB = parsed
		}
	}
	const maxBytes = maxMB > 0 ? Math.round(maxMB * 1024 * 1024) : 0
	const limitMsg =
		maxMB > 0 ? `当前视频超过 ${maxMB}MB，受小程序平台规则限制，暂不支持直接下载保存。` : ''
	return {
		maxDownloadSizeMB: maxMB,
		maxDownloadSizeBytes: maxBytes,
		maxDownloadLimitMsg: limitMsg
	}
}

// 与 src/utils/mpConfig.js 保持同步：微信小程序远程统一配置（支持环境变量 MP_NOTICE 热更新公告）
const MP_CONFIG = {
	notice: '',
	subtitle: '无水印下载 · 永久免费使用',
	inputPlaceholder: '请粘贴抖音、快手、小红书、B站、今日头条的分享内容或链接',
	multiPlatformDesc: '支持解析抖音、快手、小红书、B站、今日头条分享链接',
	platforms: [
		{ key: 'douyin', name: '抖音', icon: '/images/app/douyin.svg' },
		{ key: 'kuaishou', name: '快手', icon: '/images/app/kuaishou.svg' },
		{ key: 'xiaohongshu', name: '小红书', icon: '/images/app/xiaohongshu.svg' },
		{ key: 'bilibili', name: 'B站', icon: '/images/app/bilibili.svg' },
		{ key: 'toutiao', name: '今日头条', icon: '/images/app/toutiao.svg' }
	],
	tutorialSteps: [
		'打开抖音、快手、小红书、B站或今日头条，找到想要的视频或图文',
		'点击分享按钮，选择「复制链接」或「复制分享内容」',
		'返回小程序，粘贴链接并点击解析',
		'视频点击「下载视频」保存到相册，图片可批量选择下载'
	],
	dialogTitle: '工具说明',
	dialogSections: [
		'支持解析抖音、快手、小红书、B站、今日头条等平台的视频/图文链接，无水印下载。',
		'本工具永久免费使用，无任何隐藏收费，也不提供付费解锁功能。如遇索要费用的行为，请勿相信。',
		'我们仅将您粘贴的链接发送至解析服务器获取下载地址，不会收集、存储您的任何个人信息。解析服务器不保留任何请求日志。',
		'如有问题或建议，请联系 youhuabujianye@gmail.com'
	],
	share: {
		title: '快速解析视频，支持无水印下载',
		imageUrl: 'https://daipeng2020.oss-cn-beijing.aliyuncs.com/douyin/share2.png'
	},
	parseTimeoutMs: 15000,
	imageConcurrency: 3
}

function getMpConfig(env) {
	const envNotice = typeof env?.MP_NOTICE === 'string' ? env.MP_NOTICE.trim() : ''
	return {
		...MP_CONFIG,
		notice: envNotice || MP_CONFIG.notice
	}
}

function getPlatformMeta(platform) {
	const key = String(platform || '').toLowerCase()
	const matched = MP_CONFIG.platforms.find((p) => p.key === key)
	if (matched) {
		return { name: matched.name, icon: matched.icon }
	}
	return { name: '其他', icon: key ? `/images/app/${key}.svg` : '' }
}

const EXAMPLE_LINKS = [
	{
		platform: 'douyin',
		platformName: '抖音',
		type: 'video',
		label: '抖音视频示例',
		text: '0.05 复制打开抖音，看看【逐花归海.的作品】“我对流星许愿,希望你永远快乐·” ᴵ ʷⁱˢʰ ... https://v.douyin.com/ab9ZPlJQMuo/ e@O.xs :8pm uSL:/ 11/07 '
	},
	{
		platform: 'douyin',
		platformName: '抖音',
		type: 'image',
		label: '抖音图片示例',
		text: '6.15 复制打开抖音，看看【雪加鸭嘴兽大板砖积木的图文作品】值得长期不换的壁纸# 蓝猫图库 # 手机墙纸 # ... https://v.douyin.com/g5-Y27aXErc/ 01/15 kca:/ B@G.iP :8pm '
	},
	{
		platform: 'xiaohongshu',
		platformName: '小红书',
		type: 'video',
		label: '小红书视频示例',
		text: '不结婚以后老了谁照顾你？ https://xhslink.cn/o/3kg7wxaSFW7 先复制一下，打开【小红书】看看这篇好文！'
	},
	{
		platform: 'xiaohongshu',
		platformName: '小红书',
		type: 'image',
		label: '小红书图片示例',
		text: '“ios27 https://xhslink.cn/o/1biSEj1qpIB 复制后直接打开【小红书】，笔记就在那里等你。'
	},
	{
		platform: 'kuaishou',
		platformName: '快手',
		type: 'video',
		label: '快手视频示例',
		text: 'https://v.kuaishou.com/JUezWDe1 260904 KBS音乐银行上班路 演出顺利！身体健康最重要！"沈佳润 "沈佳润Nina "沈佳润二专whynotme 该作品在快手被播放过314.2万次，点击链接，打开【快手】直接观看！'
	},
	{
		platform: 'kuaishou',
		platformName: '快手',
		type: 'image',
		label: '快手图片示例',
		text: 'https://v.kuaishou.com/J9dNWUsH 人与人之间的缘，像一盏忽明忽暗的灯 "氛围感女头 "遗憾头像女 "好景不常在 "久久爱意PK赛 该作品在快手被播放过15万次，点击链接，打开【快手】直接观看！'
	},
	{
		platform: 'bilibili',
		platformName: '哔哩哔哩',
		type: 'video',
		label: '哔哩哔哩视频示例',
		text: '【【LCK女团】《Whiplash》视觉盛宴-哔哩哔哩】 https://b23.tv/CXsCLfp'
	},
	{
		platform: 'toutiao',
		platformName: '今日头条',
		type: 'video',
		label: '今日头条视频示例',
		text: '【立冬北京下雪啦~~还蛮美丽冻人的~~那就就骗我一次一下叭~~貌似超适合...】 点击链接打开👉 https://m.toutiao.com/is/NxDNuRHwULU/ NxDNuRHwULU` Axw:/ q@e.Ox :2am 复制此条消息，打开「今日头条APP」或「今日头条极速版APP」后直接查看~'
	}
]

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS',
	'Access-Control-Allow-Headers': 'Range, Content-Type'
}

function jsonResponse(data, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			...CORS_HEADERS
		}
	})
}

function isAllowedHost(hostname) {
	const h = (hostname || '').toLowerCase()
	return ALLOWED_HOST_SUFFIXES.some((s) => h === s || h.endsWith('.' + s))
}

function isAlwaysProxyHost(hostname) {
	return ALWAYS_PROXY_HOST_PATTERN.test((hostname || '').toLowerCase())
}

function isDirectDomain(hostname) {
	return DIRECT_DOMAIN_SET.has((hostname || '').toLowerCase())
}

function extractHostname(url) {
	if (!url) return ''
	try {
		return new URL(String(url)).hostname.toLowerCase()
	} catch {
		return ''
	}
}

// 与 src/utils/directDomains.js 保持同步：由服务端统一计算直连标记、预览代理标记与超限提示
function attachDirectFlags(videoInfo, isDirectMode = true, env = null) {
	if (!videoInfo || !videoInfo.project || !Array.isArray(videoInfo.project.url_list)) {
		return videoInfo
	}
	const platform = String(videoInfo.platform || '').toLowerCase()
	const platformMeta = getPlatformMeta(platform)
	videoInfo.platform_name = videoInfo.platform_name || platformMeta.name
	videoInfo.platform_icon = videoInfo.platform_icon || platformMeta.icon

	videoInfo.project.direct_flags = videoInfo.project.url_list.map((url) => {
		if (!isDirectMode || !url) return false
		if (String(url).includes('/api/proxyFile?url=')) return false
		if (platform === 'bilibili') return false
		const host = extractHostname(url)
		if (!host || isAlwaysProxyHost(host)) return false
		return isDirectDomain(host)
	})

	const firstUrl = videoInfo.project.url_list[0] || ''
	const firstHost = extractHostname(firstUrl)
	videoInfo.project.preview_use_proxy =
		videoInfo.project.type === 'video' &&
		isDirectMode &&
		Boolean(firstUrl && (platform === 'bilibili' || isAlwaysProxyHost(firstHost)))

	const { maxDownloadSizeBytes, maxDownloadLimitMsg } = getDownloadConfig(env)
	const firstSize = Array.isArray(videoInfo.project.size_list)
		? videoInfo.project.size_list[0]
		: 0
	videoInfo.project.download_limit_msg =
		videoInfo.project.type === 'video' &&
		maxDownloadSizeBytes > 0 &&
		typeof firstSize === 'number' &&
		firstSize > maxDownloadSizeBytes
			? maxDownloadLimitMsg
			: ''

	return videoInfo
}

async function resolveRedirect(url, ua = MOBILE_UA, maxHops = 3) {
	let cur = url
	for (let i = 0; i < maxHops; i++) {
		const r = await fetch(cur, { headers: { 'User-Agent': ua }, redirect: 'manual' })
		const loc = r.headers.get('location')
		if (r.status >= 300 && r.status < 400 && loc) {
			cur = new URL(loc, cur).toString()
		} else {
			break
		}
	}
	return cur
}

function detectPlatform(url) {
	const d = url.toLowerCase()
	if (d.includes('douyin.com') || d.includes('v.douyin.com')) return 'douyin'
	if (d.includes('kuaishou.com') || d.includes('v.kuaishou.com')) return 'kuaishou'
	if (d.includes('xiaohongshu.com') || d.includes('xhslink.')) return 'xiaohongshu'
	if (d.includes('bilibili.com') || d.includes('b23.tv')) return 'bilibili'
	if (d.includes('toutiao.com') || d.includes('toutiao')) return 'toutiao'
	return 'unknown'
}

function wrapUrlsWithProxy(data, base) {
	if (!data || typeof data !== 'object') return
	if (Array.isArray(data)) {
		data.forEach((item) => wrapUrlsWithProxy(item, base))
		return
	}
	for (const key of Object.keys(data)) {
		if (key === 'url_list' && Array.isArray(data[key])) {
			data[key] = data[key].map((u) => (u ? `${base}${encodeURIComponent(u)}` : u))
		} else if (key === 'cover' && typeof data[key] === 'string' && data[key]) {
			data[key] = `${base}${encodeURIComponent(data[key])}`
		} else if (typeof data[key] === 'object') {
			wrapUrlsWithProxy(data[key], base)
		}
	}
}

// ── 抖音解析（双域名 × 5 蜘蛛 UA 分批并发竞速 + slidesinfo） ──
async function tryDouyinJsonLd(videoId, paths = ['note']) {
	const fetchOne = async (webUrl, ua) => {
		const resp = await fetch(webUrl, { headers: { 'User-Agent': ua } })
		const html = await resp.text()
		const matches = html.match(
			/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi
		)
		if (!matches) throw new Error('no ld+json')
		for (const m of matches) {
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
					return {
						project: {
							project_id: videoId,
							title,
							desc: '',
							type: 'image',
							cover: images[0] || '',
							url_list: images,
							size_list: new Array(images.length).fill(null)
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
				}
			} catch {
				// 忽略单条无效 JSON-LD
			}
		}
		throw new Error('empty images')
	}

	for (const pathType of paths) {
		const iesUrl = `https://www.iesdouyin.com/share/${pathType}/${videoId}/`
		const wwwUrl = `https://www.douyin.com/${pathType}/${videoId}`
		const batches = [
			[
				[iesUrl, GOOGLEBOT_UA],
				[wwwUrl, BAIDUSPIDER_UA]
			],
			[
				[iesUrl, SOGOU_UA],
				[wwwUrl, SPIDER360_UA],
				[iesUrl, BINGBOT_UA]
			]
		]
		for (const batch of batches) {
			try {
				return await Promise.any(batch.map(([u, ua]) => fetchOne(u, ua)))
			} catch {
				// 当前批次全部被拦，切换下一批次
			}
		}
	}
	return null
}

async function parseDouyin(shareUrl) {
	let realUrl = shareUrl
	if (
		!/(?:video|note|slides|share\/video|share\/note)\/\d+/.test(shareUrl) &&
		!/(?:modal_id|aweme_id)=\d+/.test(shareUrl)
	) {
		realUrl = await resolveRedirect(shareUrl, MOBILE_UA)
	}
	const isNoteUrl = realUrl.includes('/note/')
	const videoId =
		realUrl.match(/(?:video|note|slides|share\/video|share\/note)\/(\d+)/)?.[1] ||
		realUrl.match(/(?:modal_id|aweme_id)=(\d+)/)?.[1]
	if (!videoId) throw new Error('无法提取抖音作品 ID')

	if (isNoteUrl) {
		const noteRes = await tryDouyinJsonLd(videoId, ['note'])
		if (noteRes) return noteRes
	}

	const slidesResp = await fetch(
		`https://www.iesdouyin.com/web/api/v2/aweme/slidesinfo/?aweme_ids=%5B${videoId}%5D&request_source=1`,
		{
			headers: {
				'User-Agent': MOBILE_UA,
				Referer: `https://www.iesdouyin.com/share/video/${videoId}/`
			}
		}
	)
	const slidesJson = await slidesResp.json()
	const data = slidesJson?.aweme_details?.[0]
	if (!data) {
		if (!isNoteUrl) {
			const fallbackNote = await tryDouyinJsonLd(videoId, ['note', 'video'])
			if (fallbackNote) return fallbackNote
		}
		throw new Error(`未能找到抖音作品数据 (videoId: ${videoId})`)
	}

	const isImage =
		isNoteUrl ||
		data.aweme_type === 2 ||
		data.aweme_type === 68 ||
		(Array.isArray(data.images) && data.images.length > 0)

	let urlList = []
	let cover = ''
	let sizeList = []

	if (isImage) {
		urlList = (data.images || [])
			.map((img) => ((img.url_list && img.url_list[0]) || '').replace('playwm', 'play'))
			.filter(Boolean)
		cover = (data.video?.cover?.url_list?.[0] || urlList[0] || '').replace('playwm', 'play')
		sizeList = new Array(urlList.length).fill(null)
	} else {
		const rawVideo = data.video?.play_addr?.url_list?.[0]
		if (rawVideo) urlList = [rawVideo.replace('playwm', 'play')]
		cover = (data.video?.cover?.url_list?.[0] || '').replace('playwm', 'play')
		const sz = data.video?.play_addr?.data_size
			? parseInt(data.video.play_addr.data_size, 10)
			: null
		sizeList = [sz]
	}

	if (urlList.length === 0) throw new Error(`未能提取到抖音媒体资源地址 (videoId: ${videoId})`)

	const authorObj = data.author || {}
	const stats = data.statistics || {}
	const rawAvatar = authorObj.avatar_thumb?.url_list?.[0] || ''

	return {
		project: {
			project_id: data.aweme_id || videoId,
			title: (data.desc || `douyin_${videoId}`).replace(/[\\/:*?"<>|]/g, '_'),
			desc: '',
			type: isImage ? 'image' : 'video',
			cover,
			url_list: urlList,
			size_list: sizeList
		},
		author: {
			author_id: authorObj.short_id || authorObj.unique_id || authorObj.uid || '',
			nickname: authorObj.nickname || '未知用户',
			avatar: rawAvatar.replace(/\/aweme\/\d+x\d+\//, '/aweme/720x720/')
		},
		statistics: {
			digg_count: stats.digg_count || 0,
			comment_count: stats.comment_count || 0,
			share_count: stats.share_count || 0,
			collect_count: stats.collect_count || 0
		},
		platform: 'douyin'
	}
}

// ── 快手解析 ─────────────────────────────────────────────
function findKuaishouPhoto(obj, depth = 0) {
	if (depth > 20 || typeof obj !== 'object' || obj === null) return null
	if (!Array.isArray(obj) && obj.mainMvUrls && obj.caption !== undefined) return obj
	const values = Array.isArray(obj) ? obj : Object.values(obj)
	for (const v of values) {
		const res = findKuaishouPhoto(v, depth + 1)
		if (res) return res
	}
	return null
}

async function parseKuaishou(shareUrl) {
	// 一次请求自动跟随重定向并拉取页面 HTML，省掉单独的 302 往返
	const resp = await fetch(shareUrl, {
		headers: {
			'User-Agent': MOBILE_UA,
			Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
			'Accept-Language': 'zh-CN,zh;q=0.9'
		},
		redirect: 'follow'
	})
	const realUrl = resp.url || shareUrl
	const shortPhotoId = realUrl.match(/\/fw\/photo\/([a-zA-Z0-9]+)/)?.[1]
	if (!shortPhotoId) throw new Error('无法从链接中提取快手作品 ID')

	const html = await resp.text()
	const stateStart = html.indexOf('window.INIT_STATE')
	if (stateStart === -1) throw new Error('无法从快手页面提取数据')
	const jsonStart = html.indexOf('{', stateStart)
	const scriptEnd = html.indexOf('</script>', stateStart)
	let jsonStr = html.slice(jsonStart, scriptEnd).trim()
	if (jsonStr.endsWith(';')) jsonStr = jsonStr.slice(0, -1)

	const photoData = findKuaishouPhoto(JSON.parse(jsonStr))
	if (!photoData) throw new Error('未找到快手作品数据')

	const caption = photoData.caption || ''
	const isVideo = !photoData.singlePicture && photoData.type === 1
	const cover = photoData.coverUrls?.[0]?.url || ''
	let urlList = []

	if (isVideo) {
		const vUrl = photoData.mainMvUrls?.[0]?.url
		if (vUrl) urlList = [vUrl]
	} else {
		const atlas = photoData.ext_params?.atlas
		if (atlas?.list?.length && atlas?.cdn?.length) {
			urlList = atlas.list.map((p, i) => `https://${atlas.cdn[i % atlas.cdn.length]}${p}`)
		} else if (cover) {
			urlList = [cover]
		}
	}

	return {
		project: {
			project_id: photoData.photoId ? String(photoData.photoId) : shortPhotoId,
			title: caption.replace(/[\\/:*?"<>|]/g, '_') || `kuaishou_${shortPhotoId}`,
			desc: caption,
			type: isVideo ? 'video' : 'image',
			cover,
			url_list: urlList,
			size_list: new Array(urlList.length).fill(null)
		},
		author: {
			author_id: photoData.userId ? String(photoData.userId) : '',
			nickname: photoData.userName || '未知用户',
			avatar: photoData.headUrls?.[0]?.url || photoData.headUrl || ''
		},
		statistics: {
			digg_count: photoData.likeCount || 0,
			comment_count: photoData.commentCount || 0,
			share_count: photoData.forwardCount || 0,
			collect_count: 0
		},
		platform: 'kuaishou'
	}
}

// ── 今日头条解析 ─────────────────────────────────────────
async function parseToutiao(shareUrl) {
	let finalUrl = shareUrl
	if (
		!/\/video\/\d+/.test(shareUrl) &&
		!/\/a\d+\//.test(shareUrl) &&
		!/\/i\d+\//.test(shareUrl) &&
		!/[?&](?:group_id|item_id)=\d+/.test(shareUrl)
	) {
		finalUrl = await resolveRedirect(shareUrl, MOBILE_UA)
	}
	const itemId =
		finalUrl.match(/\/video\/(\d+)/)?.[1] ||
		finalUrl.match(/\/a(\d+)\//)?.[1] ||
		finalUrl.match(/\/i(\d+)\//)?.[1] ||
		finalUrl.match(/[?&](?:group_id|item_id)=(\d+)/)?.[1]
	if (!itemId) throw new Error('无法从链接中提取今日头条视频 ID')

	const isFromAweme = /from_aweme=1|aweme_sdk_share/i.test(finalUrl)
	let info = null
	if (!isFromAweme) {
		const infoResp = await fetch(`https://m.toutiao.com/i${itemId}/info/v2/`, {
			headers: {
				'User-Agent': MOBILE_UA,
				Referer: `https://m.toutiao.com/video/${itemId}/`
			}
		})
		info = (await infoResp.json())?.data || null
	}

	// 兜底：抖音同步到今日头条的小视频（from_aweme=1 或 info/v2 返回空）自动复用抖音解析
	if (!info) {
		try {
			const awemeRes = await parseDouyin(`https://www.iesdouyin.com/share/video/${itemId}/`)
			if (awemeRes && awemeRes.project?.url_list?.length > 0) {
				return { ...awemeRes, platform: 'toutiao' }
			}
		} catch {
			// 抖音源兜底失败则抛出头条标准错误
		}
		throw new Error('无法获取今日头条内容数据')
	}
	if (!info.video_id && !info.play_auth_token_v2 && !info.play_url_list?.length) {
		const err = new Error('暂不支持解析文章类型内容，仅支持视频')
		err.isUserFacing = true
		throw err
	}

	let videoUrl = ''
	let videoSize = null
	if (info.play_auth_token_v2) {
		const tokenObj = JSON.parse(atob(info.play_auth_token_v2))
		if (tokenObj.GetPlayInfoToken) {
			const vodResp = await fetch(
				`https://vod.bytedanceapi.com/?${tokenObj.GetPlayInfoToken}`,
				{
					headers: { 'User-Agent': MOBILE_UA }
				}
			)
			const list = (await vodResp.json())?.Result?.Data?.PlayInfoList || []
			const mp4List = list.filter((i) => i.Format === 'mp4' && i.MainPlayUrl)
			const h264List = mp4List.filter((i) => (i.Codec || '').toLowerCase() === 'h264')
			const candidates = h264List.length ? h264List : mp4List.length ? mp4List : list
			candidates.sort((a, b) => (b.Bitrate || 0) - (a.Bitrate || 0))
			videoUrl = candidates[0]?.MainPlayUrl || candidates[0]?.BackupPlayUrl || ''
			videoSize = candidates[0]?.Size ? parseInt(candidates[0].Size, 10) : null
		}
	}
	if (!videoUrl && info.play_url_list?.length) {
		videoUrl = info.play_url_list[0].main_url || info.play_url_list[0].backup_url || ''
	}
	if (!videoUrl) throw new Error('未能提取到今日头条视频播放地址')

	const mediaUser = info.media_user || {}
	return {
		project: {
			project_id: itemId,
			title: (info.title || `toutiao_${itemId}`)
				.replace(/ - 今日头条$/, '')
				.replace(/[\\/:*?"<>|]/g, '_')
				.trim(),
			desc: info.title || '',
			type: 'video',
			cover: info.poster_url || '',
			url_list: [videoUrl],
			size_list: [videoSize],
			page_url: info.url || `https://www.toutiao.com/video/${itemId}/`,
			duration: info.video_duration || 0
		},
		author: {
			author_id: mediaUser.id ? String(mediaUser.id) : String(info.creator_uid || ''),
			nickname: mediaUser.screen_name || info.source || '未知用户',
			avatar: mediaUser.avatar_url || ''
		},
		statistics: {
			digg_count: parseInt(info.digg_count, 10) || 0,
			comment_count: parseInt(info.comment_count, 10) || 0,
			share_count: parseInt(info.repost_count, 10) || 0,
			collect_count: parseInt(info.repin_count, 10) || 0,
			view_count: parseInt(info.video_play_count || info.impression_count, 10) || 0
		},
		platform: 'toutiao'
	}
}

// ── B站解析（优先走公开 JSON API 绕开 412） ──────────────
async function parseBilibili(shareUrl) {
	let finalUrl = shareUrl
	if (!/(?:\/video\/|[?&]bvid=|b23\.tv\/)(BV[a-zA-Z0-9]+)/.test(shareUrl)) {
		finalUrl = await resolveRedirect(shareUrl, DESKTOP_UA)
	}
	const bvid =
		finalUrl.match(/\/video\/(BV[a-zA-Z0-9]+)/)?.[1] ||
		finalUrl.match(/b23\.tv\/(BV[a-zA-Z0-9]+)/)?.[1] ||
		finalUrl.match(/[?&]bvid=(BV[a-zA-Z0-9]+)/)?.[1]
	if (!bvid) throw new Error('无法提取 B 站 BV 号')

	const viewResp = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, {
		headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://www.bilibili.com/' }
	})
	const viewJson = await viewResp.json()
	const viewInfo = viewJson?.data
	if (viewJson?.code !== 0 || !viewInfo) throw new Error(`B站 view 接口异常 (${viewResp.status})`)

	const aid = viewInfo.aid
	const cid = viewInfo.pages?.[0]?.cid || viewInfo.cid
	let videoUrls = []
	let videoSize = null

	for (const qn of [80, 64, 32, 16]) {
		const playResp = await fetch(
			`https://api.bilibili.com/x/player/playurl?avid=${aid}&cid=${cid}&qn=${qn}&fnval=0&fnver=0&platform=html5`,
			{ headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://www.bilibili.com/' } }
		)
		const playJson = await playResp.json()
		if (playJson?.code === 0 && playJson?.data?.durl?.length) {
			videoUrls = playJson.data.durl.map((d) => d.url)
			videoSize = playJson.data.durl[0]?.size || null
			break
		}
	}
	if (videoUrls.length === 0) throw new Error('未获取到 B 站播放地址')

	const owner = viewInfo.owner || {}
	const stat = viewInfo.stat || {}
	return {
		project: {
			project_id: viewInfo.bvid,
			title: (viewInfo.title || `bilibili_${bvid}`).replace(/[\\/:*?"<>|]/g, '_'),
			desc: viewInfo.desc || '',
			type: 'video',
			cover: viewInfo.pic || '',
			url_list: videoUrls,
			size_list: [videoSize],
			aid,
			cid,
			duration: viewInfo.duration,
			page_count: viewInfo.videos || 1
		},
		author: {
			author_id: owner.mid ? String(owner.mid) : '',
			nickname: owner.name || '未知用户',
			avatar: owner.face || ''
		},
		statistics: {
			digg_count: stat.like || 0,
			comment_count: stat.reply || 0,
			share_count: stat.share || 0,
			collect_count: stat.favorite || 0
		},
		platform: 'bilibili'
	}
}

// ── 小红书解析（桌面端 + 移动端 H5 双策略，失败再回源） ──
function parseXhsCount(val) {
	if (typeof val === 'number') return Number.isFinite(val) ? val : 0
	if (!val) return 0
	const str = String(val).replace(/,/g, '').trim()
	if (/万$/.test(str)) return Math.round(parseFloat(str) * 10000) || 0
	if (/[kK]$/.test(str)) return Math.round(parseFloat(str) * 1000) || 0
	return parseInt(str, 10) || 0
}

async function parseXiaohongshu(shareUrl) {
	const strategies = [
		{
			name: 'Desktop',
			headers: {
				'User-Agent': DESKTOP_UA,
				Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
				'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
			}
		},
		{
			name: 'Mobile',
			headers: {
				'User-Agent': MOBILE_UA,
				Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
				'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
			}
		}
	]

	let lastErr = null
	for (const s of strategies) {
		try {
			const resp = await fetch(shareUrl, { headers: s.headers, redirect: 'follow' })
			const realUrl = resp.url || shareUrl
			const html = await resp.text()

			if (resp.status >= 400) throw new Error(`小红书请求被拦截 (HTTP ${resp.status})`)
			if (realUrl.includes('website-login/captcha') || html.includes('安全限制')) {
				throw new Error('小红书触发安全验证')
			}

			let noteId =
				realUrl.match(/\/(?:explore|discovery\/item|note)\/([a-zA-Z0-9_-]+)/)?.[1] || null
			if (!noteId && realUrl.includes('redirectPath=')) {
				try {
					const rp = decodeURIComponent(realUrl.split('redirectPath=')[1].split('&')[0])
					noteId =
						rp.match(/\/(?:explore|discovery\/item|note)\/([a-zA-Z0-9_-]+)/)?.[1] ||
						null
				} catch {
					// ignore
				}
			}

			const isNotFound =
				realUrl.includes('/404') ||
				realUrl.includes('error_code=300031') ||
				html.includes('当前笔记暂时无法浏览')

			const scriptMatch =
				html.match(/window\.__INITIAL_STATE__\s*=\s*({.*?})\s*<\/script>/s) ||
				html.match(/window\.__INITIAL_SSR_STATE__\s*=\s*({.*?})\s*<\/script>/s)
			if (!scriptMatch) {
				if (isNotFound) {
					const err = new Error(
						'抱歉，该小红书笔记不存在、已被作者下架删除或设为私密不可见~'
					)
					err.isUserFacing = true
					throw err
				}
				throw new Error(`无法提取小红书初始数据 (${s.name})`)
			}

			const jsonData = JSON.parse(scriptMatch[1].replace(/undefined/g, 'null'))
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
					const err = new Error(
						'抱歉，该小红书笔记不存在、已被作者下架删除或设为私密不可见~'
					)
					err.isUserFacing = true
					throw err
				}
				throw new Error(`未找到小红书笔记数据 (${s.name})`)
			}

			const isVideo = noteData.type === 'video' || Boolean(noteData.video?.media)
			let videoUrl = null
			let cover = ''
			let allImg = []

			if (isVideo && noteData.video) {
				const ms = noteData.video.media?.stream
				const streamList = ms?.h264 || ms?.h265 || ms?.av1
				if (streamList?.length) {
					videoUrl = streamList[0].masterUrl || streamList[0].backupUrl?.[0]
				} else if (noteData.video.url) {
					videoUrl = noteData.video.url
				}
				if (videoUrl) videoUrl = videoUrl.replace(/^http:/, 'https:')
				const firstImg = noteData.imageList?.[0]
				cover = (
					firstImg?.urlDefault ||
					firstImg?.urlPre ||
					firstImg?.url ||
					firstImg?.infoList?.[0]?.url ||
					noteData.cover?.url ||
					''
				).replace(/^http:/, 'https:')
			} else {
				allImg = (noteData.imageList || [])
					.map((img) =>
						(
							img.urlDefault ||
							img.urlPre ||
							img.url ||
							img.infoList?.[0]?.url ||
							''
						).replace(/^http:/, 'https:')
					)
					.filter(Boolean)
				cover = allImg[0] || ''
			}

			const urlList = isVideo ? (videoUrl ? [videoUrl] : []) : allImg
			if (urlList.length === 0) throw new Error('未能提取到小红书媒体地址')

			const userObj = noteData.user || {}
			const interact = noteData.interactInfo || {}
			const title = (noteData.title || noteData.desc || `xiaohongshu_${noteId}`).replace(
				/[\\/:*?"<>|]/g,
				'_'
			)

			return {
				project: {
					project_id: noteId || 'unknown',
					title,
					desc: noteData.desc || '',
					type: isVideo ? 'video' : 'image',
					cover,
					url_list: urlList,
					size_list: new Array(urlList.length).fill(null)
				},
				author: {
					author_id: userObj.userId || userObj.redId || '',
					nickname: userObj.nickname || userObj.nickName || '未知用户',
					avatar: (userObj.avatar || '')
						.replace(/^http:/, 'https:')
						.replace(/w\/\d+/, 'w/720')
				},
				statistics: {
					digg_count: parseXhsCount(interact.likedCount),
					comment_count: parseXhsCount(interact.commentCount),
					share_count: parseXhsCount(interact.shareCount),
					collect_count: parseXhsCount(interact.collectedCount)
				},
				platform: 'xiaohongshu'
			}
		} catch (err) {
			if (err.isUserFacing) throw err
			lastErr = err
		}
	}
	throw lastErr || new Error('无法从小红书页面提取有效数据')
}

// ── 统一入口 ─────────────────────────────────────────────
export default {
	async fetch(request, env, ctx) {
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: CORS_HEADERS })
		}

		const reqUrl = new URL(request.url)
		const pathname = reqUrl.pathname

		// 1. 健康检查
		if (pathname === '/' || pathname === '/health') {
			return jsonResponse({
				success: true,
				service: 'dou-cf-worker',
				colo: request.cf?.colo || 'unknown',
				status: 'ok'
			})
		}

		// 2. 示例列表与小程序远程配置（单次请求同时下发）
		if (pathname === '/api/examples') {
			const platform = reqUrl.searchParams.get('platform')?.toLowerCase()
			const type = reqUrl.searchParams.get('type')?.toLowerCase()
			let list = EXAMPLE_LINKS
			if (platform) list = list.filter((i) => i.platform === platform)
			if (type) list = list.filter((i) => i.type === type)
			return jsonResponse({ success: true, data: list, mpConfig: getMpConfig(env) })
		}

		// 2.0 客户端动态配置（下载大小限制 + 直连白名单 + 小程序远程配置）
		if (pathname === '/api/config') {
			return jsonResponse({
				success: true,
				data: {
					...getDownloadConfig(env),
					directDomains: DIRECT_DOMAINS,
					mpConfig: getMpConfig(env)
				}
			})
		}

		// 2.1 获取已验证的直连域名白名单与下载配置
		if (pathname === '/api/direct-domains') {
			return jsonResponse({
				success: true,
				data: DIRECT_DOMAINS,
				httpsList: DIRECT_DOMAINS.map((h) => `https://${h}`),
				config: getDownloadConfig(env)
			})
		}

		// 2.2 转发降级代理域名上报到主站（用于落库与 24h 冷却邮件提醒）
		if (pathname === '/api/report-proxy-fallback' && request.method === 'POST') {
			try {
				const rawBody = await request.text()
				const fb = await fetch(`${FALLBACK_ORIGIN}/api/report-proxy-fallback`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: rawBody
				})
				const fbText = await fb.text()
				return new Response(fbText, {
					status: fb.status,
					headers: {
						'Content-Type': 'application/json; charset=utf-8',
						...CORS_HEADERS
					}
				})
			} catch (e) {
				return jsonResponse({ success: false, error: e.message || '上报失败' }, 502)
			}
		}

		// 3. 解析接口
		if (pathname === '/api/parse' && request.method === 'POST') {
			let body = {}
			const ct = request.headers.get('content-type') || ''
			try {
				if (ct.includes('application/json')) {
					body = await request.json()
				} else if (ct.includes('application/x-www-form-urlencoded')) {
					const params = new URLSearchParams(await request.text())
					body = Object.fromEntries(params.entries())
				} else {
					body = await request.json()
				}
			} catch {
				// 请求体为空或非合法 JSON 时按空对象处理
			}

			const inputText = body.shareLink || body.shareText
			if (!inputText) {
				return jsonResponse(
					{ success: false, error: '请提供 shareLink 或 shareText 参数' },
					400
				)
			}

			const urls = String(inputText).match(/(https?:\/\/[a-zA-Z0-9\-._~:/?#@!$&'()*+,;=%]+)/g)
			if (!urls || urls.length === 0) {
				return jsonResponse({ success: false, error: '未找到有效的分享链接' }, 400)
			}

			const shareUrl = urls[0]
			const platform = detectPlatform(shareUrl)
			const isDirect =
				String(body.direct) === '1' || String(reqUrl.searchParams.get('direct')) === '1'
			const noCache =
				String(body.nocache) === '1' || String(reqUrl.searchParams.get('nocache')) === '1'

			// 异步上报解析记录到主站数据库（0ms 额外延迟，不阻塞返回）
			const reportRecordAsync = (videoInfo) => {
				if (!body.openid || !ctx || typeof ctx.waitUntil !== 'function' || !videoInfo)
					return
				ctx.waitUntil(
					fetch(`${FALLBACK_ORIGIN}/api/records`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							openid: body.openid,
							platform: videoInfo.platform || platform || 'unknown',
							media_type: videoInfo.project?.type || 'unknown',
							url: inputText,
							title: videoInfo.project?.title || videoInfo.project?.desc || ''
						})
					}).catch(() => {
						// 忽略记录上报失败，不影响主解析流程
					})
				)
			}

			// Cloudflare 边缘缓存（5 分钟 TTL）：重复链接/示例/分享直出 <100ms
			const edgeCache =
				typeof globalThis.caches !== 'undefined' ? globalThis.caches.default : null
			const cacheKey = new Request(
				`https://cache.dou.internal/parse?direct=${isDirect ? 1 : 0}&url=${encodeURIComponent(shareUrl)}`,
				{ method: 'GET' }
			)

			if (edgeCache && !noCache) {
				try {
					const cached = await edgeCache.match(cacheKey)
					if (cached) {
						let cachedText = await cached.text()
						try {
							const parsed = JSON.parse(cachedText)
							reportRecordAsync(parsed?.data)
							attachDirectFlags(parsed?.data, isDirect, env)
							parsed.config = getDownloadConfig(env)
							cachedText = JSON.stringify(parsed)
						} catch {
							// ignore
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
					// 忽略边缘缓存读取异常
				}
			}

			const fallbackToOrigin = async () => {
				const fb = await fetch(`${FALLBACK_ORIGIN}/api/parse`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						shareText: inputText,
						openid: body.openid,
						direct: isDirect ? 1 : 0
					})
				})
				let fbText = await fb.text()
				if (fb.status === 200) {
					try {
						const parsed = JSON.parse(fbText)
						if (parsed?.success && parsed?.data) {
							attachDirectFlags(parsed.data, isDirect, env)
							parsed.config = getDownloadConfig(env)
							fbText = JSON.stringify(parsed)
							if (edgeCache && !noCache && ctx?.waitUntil) {
								ctx.waitUntil(
									edgeCache.put(
										cacheKey,
										new Response(fbText, {
											status: 200,
											headers: {
												'Content-Type': 'application/json; charset=utf-8',
												'Cache-Control': 'public, max-age=300'
											}
										})
									)
								)
							}
						}
					} catch {
						// ignore
					}
				}
				return new Response(fbText, {
					status: fb.status,
					headers: {
						'Content-Type': 'application/json; charset=utf-8',
						'X-Cache': 'MISS',
						...CORS_HEADERS
					}
				})
			}

			try {
				let videoInfo
				if (platform === 'douyin') {
					try {
						videoInfo = await parseDouyin(shareUrl)
					} catch (dyErr) {
						if (dyErr.isUserFacing) throw dyErr
						// 抖音遇边缘 IP 限频时，先回源 Vercel 香港机房兜底
						const fbResp = await fallbackToOrigin()
						if (fbResp.status === 200) return fbResp
						// 若配置了外部垫底解析服务（环境变量 DOUYIN_FALLBACK_API），自动降级调用
						if (env?.DOUYIN_FALLBACK_API) {
							const extResp = await fetch(env.DOUYIN_FALLBACK_API, {
								method: 'POST',
								headers: { 'Content-Type': 'application/json' },
								body: JSON.stringify({
									shareText: inputText,
									direct: isDirect ? 1 : 0
								})
							})
							if (extResp.ok) {
								let extText = await extResp.text()
								try {
									const parsed = JSON.parse(extText)
									if (parsed?.success && parsed?.data) {
										attachDirectFlags(parsed.data, isDirect, env)
										parsed.config = getDownloadConfig(env)
										extText = JSON.stringify(parsed)
									}
								} catch {
									// ignore
								}
								return new Response(extText, {
									status: 200,
									headers: {
										'Content-Type': 'application/json; charset=utf-8',
										'X-Cache': 'FALLBACK',
										...CORS_HEADERS
									}
								})
							}
						}
						return fbResp
					}
				} else if (platform === 'kuaishou') videoInfo = await parseKuaishou(shareUrl)
				else if (platform === 'toutiao') videoInfo = await parseToutiao(shareUrl)
				else if (platform === 'bilibili') {
					try {
						videoInfo = await parseBilibili(shareUrl)
					} catch {
						return await fallbackToOrigin()
					}
				} else if (platform === 'xiaohongshu') {
					try {
						videoInfo = await parseXiaohongshu(shareUrl)
					} catch (xhsErr) {
						if (xhsErr.isUserFacing) throw xhsErr
						return await fallbackToOrigin()
					}
				} else {
					return jsonResponse(
						{ success: false, error: `暂不支持该平台: ${platform}` },
						400
					)
				}

				attachDirectFlags(videoInfo, isDirect, env)
				if (!isDirect) {
					wrapUrlsWithProxy(videoInfo, `${reqUrl.origin}/api/proxyFile?url=`)
				}

				reportRecordAsync(videoInfo)

				const payloadText = JSON.stringify({
					success: true,
					data: videoInfo,
					config: getDownloadConfig(env),
					message: '解析成功',
					timestamp: new Date().toISOString()
				})

				if (edgeCache && !noCache && ctx?.waitUntil) {
					ctx.waitUntil(
						edgeCache.put(
							cacheKey,
							new Response(payloadText, {
								status: 200,
								headers: {
									'Content-Type': 'application/json; charset=utf-8',
									'Cache-Control': 'public, max-age=300'
								}
							})
						)
					)
				}

				return new Response(payloadText, {
					status: 200,
					headers: {
						'Content-Type': 'application/json; charset=utf-8',
						'X-Cache': 'MISS',
						...CORS_HEADERS
					}
				})
			} catch (error) {
				const platformNames = {
					douyin: '抖音',
					xiaohongshu: '小红书',
					kuaishou: '快手',
					bilibili: '哔哩哔哩',
					toutiao: '今日头条'
				}
				const isUserMsg =
					error.isUserFacing ||
					/已被.*删除|不存在|下架|私密|无权访问|暂时无法浏览/.test(error.message || '')
				const msg = isUserMsg
					? error.message
					: `抱歉，${platformNames[platform] || '该平台'}近期风控比较严，暂时没法解析啦，建议先试试其他平台~`
				return jsonResponse(
					{
						success: false,
						error: msg,
						timestamp: new Date().toISOString()
					},
					400
				)
			}
		}

		// 4. 高速流式下载代理
		if (pathname === '/api/proxyFile' || pathname === '/api/download-stream') {
			const target = reqUrl.searchParams.get('url')
			if (!target) return jsonResponse({ success: false, error: '请提供 url 参数' }, 400)

			let targetUrl
			try {
				targetUrl = new URL(target)
			} catch {
				return jsonResponse({ success: false, error: '无效的 url 参数' }, 400)
			}

			if (!isAllowedHost(targetUrl.hostname)) {
				return jsonResponse(
					{ success: false, error: `不支持代理该域名: ${targetUrl.hostname}` },
					403
				)
			}

			// 若目标域名非 B 站，且未收录在 DIRECT_DOMAINS 或客户端显式标记直连降级(fallback=1)，由服务端异步发邮件提醒
			const proxyHost = targetUrl.hostname.toLowerCase()
			const isClientFallback = reqUrl.searchParams.get('fallback') === '1'
			const fbPlatform = reqUrl.searchParams.get('platform') || 'unknown'
			const fbMediaType =
				reqUrl.searchParams.get('mediaType') ||
				(pathname === '/api/download-stream' ? 'video' : 'unknown')
			const fbSource = isClientFallback
				? reqUrl.searchParams.get('source') || 'client-fallback'
				: 'worker-proxy'
			const fbReason =
				reqUrl.searchParams.get('reason') ||
				(isClientFallback
					? `客户端直连失败自动降级 Worker ${pathname}`
					: `请求进入 Worker ${pathname}，且该域名尚未配置在 DIRECT_DOMAINS 中`)
			const reportCacheKey = `${proxyHost}:${isClientFallback ? 'fb' : 'miss'}`

			if (
				!isAlwaysProxyHost(proxyHost) &&
				String(fbPlatform).toLowerCase() !== 'bilibili' &&
				(isClientFallback || !isDirectDomain(proxyHost)) &&
				!WORKER_REPORTED_FALLBACK_HOSTS.has(reportCacheKey) &&
				ctx &&
				typeof ctx.waitUntil === 'function'
			) {
				WORKER_REPORTED_FALLBACK_HOSTS.add(reportCacheKey)
				ctx.waitUntil(
					fetch(`${FALLBACK_ORIGIN}/api/report-proxy-fallback`, {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: JSON.stringify({
							host: proxyHost,
							url: targetUrl.toString(),
							platform: fbPlatform,
							mediaType: fbMediaType,
							source: fbSource,
							reason: fbReason
						})
					}).catch(() => {})
				)
			}

			const headers = new Headers({ 'User-Agent': DESKTOP_UA })
			const range = request.headers.get('Range')
			if (range && pathname === '/api/proxyFile') headers.set('Range', range)
			if (/bilivideo\.|hdslb\.com|akamaized\.net/i.test(targetUrl.hostname)) {
				headers.set('Referer', 'https://www.bilibili.com/')
			}

			const upstream = await fetch(targetUrl.toString(), { headers, redirect: 'follow' })
			if (!upstream.ok && upstream.status !== 206) {
				return jsonResponse(
					{ success: false, error: `远程资源不可访问 (HTTP ${upstream.status})` },
					400
				)
			}

			// 非分片完整下载时执行统一大小限制校验（与源站 video.js 保持同步）
			const { maxDownloadSizeBytes, maxDownloadLimitMsg } = getDownloadConfig(env)
			const upstreamLen = parseInt(upstream.headers.get('content-length') || '0', 10)
			if (
				maxDownloadSizeBytes > 0 &&
				upstream.status !== 206 &&
				!range &&
				upstreamLen > maxDownloadSizeBytes
			) {
				try {
					upstream.body?.cancel?.()
				} catch {
					// ignore
				}
				return jsonResponse({ success: false, error: maxDownloadLimitMsg }, 400)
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

		return jsonResponse({ success: false, error: 'Not Found' }, 404)
	}
}
