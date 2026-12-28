/**
 * 全站 SEO 与多平台路由配置（单一真相来源）
 * 6 个 URL（/、/douyin、/xiaohongshu、/kuaishou、/bilibili、/toutiao）展示完全一致的页面内容，
 * 仅在 <head> 中保留各自精准的 title / description / keywords / canonical / JSON-LD
 */

const SITE_LASTMOD = '2026-12-28'

const PAGE_COPY = {
	h1Text: '多平台无水印解析下载',
	headerSubtitle: '无水印下载 · 永久免费使用',
	inputPlaceholder: '请粘贴抖音、快手、小红书、B站、今日头条的分享内容或链接',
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
	footerDesc: '支持抖音、小红书、快手、哔哩哔哩（B站）、今日头条原画直出，无需登录、永久免费',
	featureList: [
		'抖音无水印视频与图文下载',
		'小红书无水印视频与高清图集提取',
		'快手无水印视频与图集下载',
		'哔哩哔哩(B站)高清视频解析下载',
		'今日头条高清视频直链提取下载'
	]
}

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
	appName: '天天下载',
	alternateName: '多平台无水印视频图集解析下载工具',
	appDescription:
		'提供抖音、小红书、快手、哔哩哔哩（B站）、今日头条等多平台视频与图文无水印提取解析和在线下载服务。',
	...PAGE_COPY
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
		appName: '天天下载 - 抖音无水印视频与图文下载工具',
		alternateName: '抖音在线去水印解析工具',
		appDescription:
			'免费在线提取抖音无水印原画视频、封面图与高清图文合集，支持直接粘贴抖音 App 分享口令。',
		...PAGE_COPY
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
		appName: '天天下载 - 小红书无水印图集与视频下载工具',
		alternateName: '小红书在线去水印原图提取工具',
		appDescription:
			'免费解析小红书图文笔记与视频笔记，自动去除平台水印标识，支持高清原图批量勾选保存。',
		...PAGE_COPY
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
		appName: '天天下载 - 快手无水印视频与图集下载工具',
		alternateName: '快手在线去水印解析工具',
		appDescription:
			'免费解析快手短视频与图集作品，自动去除快手水印标识，提供原画视频直连下载与封面提取。',
		...PAGE_COPY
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
		appName: '天天下载 - B站（哔哩哔哩）高清视频解析下载工具',
		alternateName: '哔哩哔哩在线视频提取工具',
		appDescription:
			'免费解析哔哩哔哩（B站）视频链接，支持在线播放预览、高清 MP4 视频下载及作品原图封面保存。',
		...PAGE_COPY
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
		appName: '天天下载 - 今日头条高清视频解析下载工具',
		alternateName: '今日头条无水印视频提取工具',
		appDescription:
			'免费在线提取今日头条高清无水印视频与封面原图，支持直接粘贴头条 App 分享链接高速直连保存。',
		...PAGE_COPY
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
					name: seo.navLabel,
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
	PAGE_COPY,
	HOME_SEO,
	PLATFORM_SEO_LIST,
	PLATFORM_SEO_MAP,
	SEO_NAV_LINKS,
	SITEMAP_URLS,
	getSeoPage,
	buildJsonLd,
	getSiteVerificationMeta
}
