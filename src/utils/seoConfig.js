/**
 * 全站 SEO 与多平台独立落地页统一配置（单一真相来源）
 * 覆盖：聚合首页（/）与 5 个平台专属落地页（/douyin、/xiaohongshu、/kuaishou、/bilibili、/toutiao）
 */

const SITE_LASTMOD = '2026-12-28'

const HOME_SEO = {
	key: 'home',
	path: '/',
	platformKey: null,
	navLabel: '全部平台',
	title: '天天下载 - 抖音小红书快手B站头条无水印视频下载',
	description:
		'天天下载是免费在线多平台无水印视频与图集解析下载工具，支持抖音去水印、小红书高清图集提取、快手原画下载、B站高清视频解析及今日头条视频直链下载，无需登录、永久免费。',
	keywords:
		'抖音去水印, 抖音视频下载, 小红书图集下载, 小红书无水印, 快手去水印, B站视频解析下载, 今日头条视频下载, 今日头条去水印, 短视频去水印在线工具, 天天下载',
	ogTitle: '天天下载 - 免费多平台无水印视频与图集解析下载',
	ogDescription:
		'支持抖音、小红书、快手、B站、今日头条视频与图集在线无水印提取下载，原画直出，永久免费。',
	h1Text: '多平台无水印解析下载',
	headerSubtitle: '无水印下载 · 永久免费使用',
	inputPlaceholder: '请粘贴抖音、快手、小红书、B站、今日头条的分享内容或链接',
	appName: '天天下载',
	alternateName: '多平台无水印视频图集解析下载工具',
	appDescription:
		'提供抖音、小红书、快手、哔哩哔哩（B站）、今日头条等多平台视频与图文无水印提取解析和在线下载服务。',
	featureList: [
		'抖音无水印视频与图文下载',
		'小红书无水印视频与高清图集提取',
		'快手无水印视频与图集下载',
		'哔哩哔哩(B站)高清视频解析下载',
		'今日头条高清视频直链提取下载'
	],
	howToName: '如何免费无水印下载抖音、小红书、快手、B站、今日头条视频或图集',
	tutorialSteps: [
		'打开抖音、快手、小红书、B站或今日头条，找到想要的视频或图文',
		'点击分享按钮，选择「复制链接」或「复制分享内容」',
		'返回网页，粘贴链接并点击「立即解析」',
		'视频点击「下载视频」保存到本地，图集可批量勾选下载'
	],
	faqs: [
		{
			q: '天天下载支持哪些平台的无水印解析？',
			a: '目前支持抖音（视频与图文）、小红书（视频与图集）、快手（视频与图集）、哔哩哔哩 B站（视频）以及今日头条（视频）的无水印解析与下载。'
		},
		{
			q: '天天下载是否收费或需要注册登录？',
			a: '完全免费，无需注册或登录账号，复制分享链接即可直接在线解析下载。'
		},
		{
			q: '支持电脑端和手机浏览器使用吗？',
			a: '支持，兼容电脑浏览器、iOS Safari、Android 浏览器及微信内置浏览器的在线预览与下载。'
		}
	],
	footerTitle: '天天下载 · 免费多平台无水印视频与图集解析工具',
	footerDesc: '支持抖音、小红书、快手、哔哩哔哩（B站）、今日头条原画直出，无需登录、永久免费'
}

const PLATFORM_SEO_LIST = [
	{
		key: 'douyin',
		path: '/douyin',
		platformKey: 'douyin',
		name: '抖音',
		navLabel: '抖音去水印',
		title: '抖音去水印 - 无水印视频与图文免费下载 | 天天下载',
		description:
			'免费在线抖音去水印解析工具，粘贴抖音分享口令或 v.douyin.com 链接，一键提取原画无水印 MP4 视频、高清封面图及无水印图文作品，电脑与手机浏览器均可直接保存。',
		keywords:
			'抖音去水印, 抖音无水印视频下载, 抖音图文下载, 抖音原画提取, 抖音解析在线工具, 抖音去水印网站, 天天下载',
		ogTitle: '抖音去水印 - 免费抖音无水印视频与图文下载',
		ogDescription:
			'粘贴抖音分享口令一键去除平台水印，支持原画 MP4 视频、封面图及高清多图笔记免费下载。',
		h1Text: '抖音无水印视频下载',
		headerSubtitle: '抖音视频与图文原画去水印 · 永久免费',
		inputPlaceholder: '请粘贴抖音分享口令或 v.douyin.com 链接（也支持其他平台）',
		appName: '天天下载 - 抖音无水印视频与图文下载工具',
		alternateName: '抖音在线去水印解析工具',
		appDescription:
			'免费在线提取抖音无水印原画视频、封面图与高清图文合集，支持直接粘贴抖音 App 分享口令。',
		featureList: [
			'抖音短视频原画无水印 MP4 下载',
			'抖音图文作品高清无水印批量打包保存',
			'自动提取抖音作品原图封面与文案',
			'支持电脑端与手机浏览器免费直连下载'
		],
		howToName: '如何免费下载抖音无水印视频与图文',
		tutorialSteps: [
			'打开抖音 App 或网页版，找到需要保存的视频或图文作品',
			'点击右下角「分享」图标，选择「复制链接」获取分享口令',
			'将分享口令粘贴到上方输入框，点击「立即解析」',
			'预览无水印画质后点击「下载视频」，图集可一键全选保存'
		],
		faqs: [
			{
				q: '抖音分享口令里带中文文案可以直接粘贴吗？',
				a: '可以。无需手动删掉中文标题或口令文字，直接整段粘贴到输入框即可自动识别其中的抖音链接。'
			},
			{
				q: '支持抖音图文和高清封面图下载吗？',
				a: '支持。解析抖音图文作品可展示全部无水印高清原图并支持批量勾选下载；视频作品也提供「保存封面」按钮。'
			},
			{
				q: '下载的抖音视频是原画无水印版本吗？',
				a: '是的，自动去除抖音账号水印与片尾标识，优先提取官方最高清晰度原画视频流并支持高速直连保存。'
			}
		],
		footerTitle: '天天下载 · 抖音无水印视频与图文在线解析工具',
		footerDesc: '专注抖音原画去水印提取，同时支持小红书、快手、B站、今日头条免费下载'
	},
	{
		key: 'xiaohongshu',
		path: '/xiaohongshu',
		platformKey: 'xiaohongshu',
		name: '小红书',
		navLabel: '小红书无水印',
		title: '小红书去水印 - 无水印图集与视频免费下载 | 天天下载',
		description:
			'免费在线小红书去水印解析下载工具，支持 xhslink.com 短链与笔记分享链接，一键提取小红书无水印高清原图集与原画视频，无需注册登录，批量勾选快速保存到本地。',
		keywords:
			'小红书去水印, 小红书无水印图集下载, 小红书图片去水印, 小红书视频下载, 小红书原图提取, xhslink解析, 天天下载',
		ogTitle: '小红书去水印 - 免费小红书无水印图集与视频下载',
		ogDescription:
			'粘贴小红书笔记分享链接，一键去除右下角水印，支持多图高清原图批量保存与无水印视频下载。',
		h1Text: '小红书无水印下载',
		headerSubtitle: '小红书高清图集与视频去水印 · 永久免费',
		inputPlaceholder: '请粘贴小红书分享内容或 xhslink.com 链接（也支持其他平台）',
		appName: '天天下载 - 小红书无水印图集与视频下载工具',
		alternateName: '小红书在线去水印原图提取工具',
		appDescription:
			'免费解析小红书图文笔记与视频笔记，自动去除平台水印标识，支持高清原图批量勾选保存。',
		featureList: [
			'小红书多图笔记高清无水印原图提取',
			'小红书无水印视频原画下载与封面保存',
			'兼容 xhslink.com 短链与网页端笔记地址',
			'支持一键全选或单张勾选批量保存'
		],
		howToName: '如何免费提取小红书无水印图集与视频',
		tutorialSteps: [
			'打开小红书 App 或网页端，进入想要保存的图文或视频笔记',
			'点击右上角「分享」按钮，选择「复制链接」',
			'回到本页将复制的分享文案粘贴到输入框并点击「立即解析」',
			'图集可全选或勾选需要的图片批量下载，视频直接点击「下载视频」'
		],
		faqs: [
			{
				q: '小红书多图笔记可以批量下载无水印原图吗？',
				a: '可以。解析后会展示笔记内所有高清无水印图片，默认已全选，点击底部「下载图片」即可依次保存到本地，也可以手动勾选单张。'
			},
			{
				q: '支持小红书视频笔记和 xhslink 短链吗？',
				a: '支持。无论是 App 分享生成的 xhslink.com 短链接，还是浏览器复制的 xiaohongshu.com 笔记网址，都能直接解析。'
			},
			{
				q: '提取出来的小红书图片会被压缩画质吗？',
				a: '不会压缩。解析器直接提取小红书 CDN 无水印原图地址，保留原始分辨率与清晰度。'
			}
		],
		footerTitle: '天天下载 · 小红书无水印图集与视频解析工具',
		footerDesc: '支持小红书高清原图批量提取与视频去水印，同时兼容抖音、快手、B站、今日头条'
	},
	{
		key: 'kuaishou',
		path: '/kuaishou',
		platformKey: 'kuaishou',
		name: '快手',
		navLabel: '快手去水印',
		title: '快手去水印 - 原画无水印视频与图集下载 | 天天下载',
		description:
			'免费在线快手去水印解析下载工具，粘贴快手分享口令或 v.kuaishou.com 短链接，一键去除快手 ID 水印，提取高清原画 MP4 视频与无水印图集，电脑和手机均可免费使用。',
		keywords:
			'快手去水印, 快手无水印视频下载, 快手图集下载, 快手原画解析, 快手去水印在线工具, v.kuaishou.com解析, 天天下载',
		ogTitle: '快手去水印 - 免费快手无水印原画视频与图集下载',
		ogDescription:
			'支持快手 App 分享口令一键解析，去除快手水印并免费下载高清原画视频与无水印图集。',
		h1Text: '快手无水印视频下载',
		headerSubtitle: '快手原画视频与图集去水印 · 永久免费',
		inputPlaceholder: '请粘贴快手分享口令或 v.kuaishou.com 链接（也支持其他平台）',
		appName: '天天下载 - 快手无水印视频与图集下载工具',
		alternateName: '快手在线去水印解析工具',
		appDescription:
			'免费解析快手短视频与图集作品，自动去除快手水印标识，提供原画视频直连下载与封面提取。',
		featureList: [
			'快手短视频无水印原画 MP4 提取',
			'快手图集作品无水印原图批量下载',
			'支持快手分享口令与短链接自动识别',
			'免登录免安装，电脑手机浏览器即开即用'
		],
		howToName: '如何免费下载快手无水印视频与图集',
		tutorialSteps: [
			'打开快手 App，浏览并找到想要下载的视频或图集作品',
			'点击右下角「分享」按钮，选择「复制链接」',
			'回到本页将快手分享内容粘贴进输入框，点击「立即解析」',
			'解析完成后点击「下载视频」或批量勾选图片保存到本地'
		],
		faqs: [
			{
				q: '快手复制的分享文案很长需要手动截断吗？',
				a: '不需要。整段粘贴快手复制的分享内容即可，系统会自动提取其中的有效作品链接并解析。'
			},
			{
				q: '支持快手图集和长图作品去水印吗？',
				a: '支持。快手视频与图集均支持无水印解析，图集支持预览大图与一键批量下载。'
			},
			{
				q: '快手视频下载失败或打不开怎么办？',
				a: '页面已内置「高速直连 + 自动切换代理下载」双通道机制，若直连受网络限制会自动切换代理流下载，也可稍后重试。'
			}
		],
		footerTitle: '天天下载 · 快手无水印视频与图集在线解析工具',
		footerDesc: '支持快手原画视频去水印与图集提取，同时兼容抖音、小红书、B站、今日头条'
	},
	{
		key: 'bilibili',
		path: '/bilibili',
		platformKey: 'bilibili',
		name: '哔哩哔哩（B站）',
		navLabel: 'B站视频下载',
		title: 'B站视频下载 - 哔哩哔哩高清视频解析下载 | 天天下载',
		description:
			'免费在线 B站（哔哩哔哩）视频解析下载工具，支持 b23.tv 分享短链、BV 号与网页视频链接，一键在线预览与提取高清 MP4 视频及原图封面，无需安装客户端，永久免费。',
		keywords:
			'B站视频下载, 哔哩哔哩视频解析, bilibili视频下载, b23.tv解析, B站高清视频在线下载, B站封面下载, 天天下载',
		ogTitle: 'B站视频下载 - 免费哔哩哔哩高清视频解析下载',
		ogDescription:
			'支持 B站分享链接、b23.tv 短链与 BV 网址一键解析，在线预览并下载高清视频与封面图。',
		h1Text: 'B站高清视频解析下载',
		headerSubtitle: '哔哩哔哩视频与封面一键提取 · 永久免费',
		inputPlaceholder: '请粘贴 B站分享内容、b23.tv 短链或 BV 视频链接',
		appName: '天天下载 - B站（哔哩哔哩）高清视频解析下载工具',
		alternateName: '哔哩哔哩在线视频提取工具',
		appDescription:
			'免费解析哔哩哔哩（B站）视频链接，支持在线播放预览、高清 MP4 视频下载及作品原图封面保存。',
		featureList: [
			'支持 b23.tv 手机分享短链与网页 BV 链接',
			'自动代理转发解决 B站防盗链，支持在线预览',
			'支持一键提取 B站高清视频封面原图',
			'免登录免插件，手机与电脑浏览器直接下载'
		],
		howToName: '如何免费解析下载 B站（哔哩哔哩）高清视频',
		tutorialSteps: [
			'打开哔哩哔哩 App 或网页版，进入想要保存的视频页面',
			'点击「分享」按钮选择「复制链接」（或直接复制浏览器地址栏链接）',
			'在本页输入框粘贴链接，点击「立即解析」',
			'预览无误后点击「下载视频」保存 MP4，也可点击「保存封面」提取封面图'
		],
		faqs: [
			{
				q: '支持 B站手机端分享的 b23.tv 短链接吗？',
				a: '支持。App 复制的带标题分享文本、b23.tv 短链接以及 bilibili.com/video/BV... 网页地址都能直接识别解析。'
			},
			{
				q: '为什么 B站视频可以无防盗链直接预览和下载？',
				a: '由于 B站 CDN 校验 Referer，本站已为 B站自动启用专用高速代理通道，无需手动设置请求头即可直接在线播放与下载。'
			},
			{
				q: '可以单独保存 B站视频的高清封面图吗？',
				a: '可以。解析完成后在视频预览区右上角点击「保存封面」，即可直接下载该视频的原图封面。'
			}
		],
		footerTitle: '天天下载 · 哔哩哔哩（B站）高清视频解析下载工具',
		footerDesc: '支持 B站高清视频与封面一键提取，同时兼容抖音、小红书、快手、今日头条'
	},
	{
		key: 'toutiao',
		path: '/toutiao',
		platformKey: 'toutiao',
		name: '今日头条',
		navLabel: '今日头条视频下载',
		title: '今日头条视频下载 - 高清无水印视频提取 | 天天下载',
		description:
			'免费在线今日头条视频解析下载工具，粘贴今日头条或西瓜视频分享链接，一键提取高清无水印 MP4 视频直链与封面原图，免登录免客户端，电脑和手机浏览器均可快速保存。',
		keywords:
			'今日头条视频下载, 今日头条去水印, 头条视频解析, 西瓜视频下载, 头条无水印视频提取, 天天下载',
		ogTitle: '今日头条视频下载 - 免费头条高清视频无水印提取',
		ogDescription:
			'粘贴今日头条分享链接，一键解析高清无水印视频直链与原图封面，免费极速保存到本地。',
		h1Text: '今日头条视频下载',
		headerSubtitle: '今日头条高清视频无水印直链提取 · 永久免费',
		inputPlaceholder: '请粘贴今日头条分享内容或视频链接（也支持其他平台）',
		appName: '天天下载 - 今日头条高清视频解析下载工具',
		alternateName: '今日头条无水印视频提取工具',
		appDescription:
			'免费在线提取今日头条高清无水印视频与封面原图，支持直接粘贴头条 App 分享链接高速直连保存。',
		featureList: [
			'今日头条高清无水印 MP4 视频直链提取',
			'支持头条 App 分享短链与网页视频链接',
			'一键保存视频原图封面与作品文案',
			'直连优先 + 自动降级代理保障下载成功率'
		],
		howToName: '如何免费下载今日头条高清无水印视频',
		tutorialSteps: [
			'打开今日头条 App 或网页端，找到想要下载的视频内容',
			'点击分享按钮并选择「复制链接」',
			'将分享内容粘贴到上方输入框，点击「立即解析」',
			'解析完成后点击「下载视频」即可保存高清 MP4 到本地'
		],
		faqs: [
			{
				q: '支持今日头条 App 分享的短链接吗？',
				a: '支持。无论是 App 内复制的带文字分享短链，还是网页版 toutiao.com 视频地址，均支持直接粘贴解析。'
			},
			{
				q: '今日头条视频下载是否保留原画清晰度？',
				a: '是的，解析器会优先匹配最高画质的官方无水印视频流，并支持同时提取原图封面。'
			},
			{
				q: '需要下载专门的客户端或登录头条账号吗？',
				a: '完全不需要。打开网页直接粘贴链接即可在线解析并保存到手机或电脑本地。'
			}
		],
		footerTitle: '天天下载 · 今日头条高清视频无水印解析工具',
		footerDesc: '支持今日头条高清视频直链下载，同时兼容抖音、小红书、快手、哔哩哔哩（B站）'
	}
]

const PLATFORM_SEO_MAP = Object.fromEntries(PLATFORM_SEO_LIST.map((item) => [item.key, item]))

const SEO_NAV_LINKS = [
	{ key: 'home', path: '/', label: HOME_SEO.navLabel },
	...PLATFORM_SEO_LIST.map((item) => ({
		key: item.key,
		path: item.path,
		label: item.navLabel
	}))
]

const SITEMAP_URLS = [
	{ path: '/', changefreq: 'weekly', priority: '1.0', lastmod: SITE_LASTMOD },
	...PLATFORM_SEO_LIST.map((item) => ({
		path: item.path,
		changefreq: 'weekly',
		priority: '0.9',
		lastmod: SITE_LASTMOD
	}))
]

function getSeoPage(platformKey = null) {
	if (!platformKey) return HOME_SEO
	return PLATFORM_SEO_MAP[String(platformKey).toLowerCase()] || null
}

function buildJsonLd(seo, siteOrigin) {
	const canonicalUrl = `${siteOrigin}${seo.path}`
	const graph = [
		{
			'@type': 'WebApplication',
			name: seo.appName,
			alternateName: seo.alternateName,
			url: canonicalUrl,
			inLanguage: 'zh-CN',
			description: seo.appDescription,
			applicationCategory: 'MultimediaApplication',
			operatingSystem: 'All',
			featureList: seo.featureList,
			offers: {
				'@type': 'Offer',
				price: '0',
				priceCurrency: 'CNY'
			}
		},
		{
			'@type': 'HowTo',
			name: seo.howToName,
			step: seo.tutorialSteps.map((text, idx) => ({
				'@type': 'HowToStep',
				position: idx + 1,
				name: `步骤 ${idx + 1}`,
				text
			}))
		},
		{
			'@type': 'FAQPage',
			mainEntity: seo.faqs.map((item) => ({
				'@type': 'Question',
				name: item.q,
				acceptedAnswer: {
					'@type': 'Answer',
					text: item.a
				}
			}))
		}
	]

	if (seo.platformKey) {
		graph.push({
			'@type': 'BreadcrumbList',
			itemListElement: [
				{
					'@type': 'ListItem',
					position: 1,
					name: '首页',
					item: `${siteOrigin}/`
				},
				{
					'@type': 'ListItem',
					position: 2,
					name: seo.h1Text,
					item: canonicalUrl
				}
			]
		})
	}

	return JSON.stringify({
		'@context': 'https://schema.org',
		'@graph': graph
	}).replace(/</g, '\\u003c')
}

function getSiteVerificationMeta() {
	return {
		baidu: (process.env.SEO_BAIDU_VERIFY || '').trim(),
		bing: (process.env.SEO_BING_VERIFY || '').trim(),
		google: (process.env.SEO_GOOGLE_VERIFY || '').trim()
	}
}

module.exports = {
	SITE_LASTMOD,
	HOME_SEO,
	PLATFORM_SEO_LIST,
	PLATFORM_SEO_MAP,
	SEO_NAV_LINKS,
	SITEMAP_URLS,
	getSeoPage,
	buildJsonLd,
	getSiteVerificationMeta
}
