/**
 * 全站 SEO 与多平台路由配置（单一真相来源）
 * 6 个 URL（/、/douyin、/xiaohongshu、/kuaishou、/bilibili、/toutiao）共用统一交互壳层，
 * 同时在 <head>、页面正文（H1 / 占位提示 / 教程步骤 / 专属 FAQ / 页脚）与 JSON-LD 均提供各自差异化内容，
 * 避免多平台落地页被搜索引擎判定为重复页面。
 */

const fs = require('fs')
const path = require('path')

function computeSiteLastmod() {
	const files = [
		__filename,
		path.join(__dirname, 'mpConfig.js'),
		path.join(__dirname, '../views/index/index.ejs'),
		path.join(__dirname, '../../public/css/index.css'),
		path.join(__dirname, '../../public/js/index.js')
	]
	let latestMs = 0
	for (const filePath of files) {
		try {
			const m = fs.statSync(filePath).mtimeMs
			if (m > latestMs) latestMs = m
		} catch {
			// ignore
		}
	}
	if (!latestMs) return '2026-12-29'
	return new Date(latestMs + 8 * 3600000).toISOString().slice(0, 10)
}

const SITE_LASTMOD = computeSiteLastmod()

const HOME_SEO = {
	key: 'home',
	path: '/',
	platformKey: null,
	navLabel: '全部平台',
	title: '天天下载 - 抖音小红书快手B站头条无水印视频与原图下载',
	description:
		'天天下载是免费无广告的在线多平台无水印视频与图集解析下载工具，支持抖音去水印、小红书高清原图集提取、快手原画下载、B站（哔哩哔哩）高清视频与封面解析及今日头条视频下载，并支持一键提取文案，无需登录、永久免费。',
	keywords:
		'抖音去水印, 抖音视频下载, 小红书图集下载, 小红书无水印, 快手去水印, B站视频下载, 哔哩哔哩视频解析下载, B站封面下载, 今日头条视频下载, 视频文案提取, 短视频去水印在线工具, 天天下载',
	ogTitle: '天天下载 - 免费多平台无水印视频与图集解析下载',
	ogDescription:
		'支持抖音、小红书、快手、B站（哔哩哔哩）、今日头条视频与图集在线无水印提取，支持高清封面下载与文案复制，免费无广告。',
	appName: '天天下载',
	alternateName: '多平台无水印视频图集解析下载工具',
	appDescription:
		'提供抖音、小红书、快手、B站（哔哩哔哩）、今日头条等多平台视频与图文无水印提取、高清封面保存和文案复制服务。',
	h1Text: '多平台无水印解析下载',
	headerSubtitle: '无水印下载 · 永久免费使用',
	inputPlaceholder: '请粘贴抖音、快手、小红书、B站（哔哩哔哩）、今日头条的分享内容或链接',
	howToName: '如何免费无水印下载抖音、小红书、快手、B站与今日头条视频或图集',
	tutorialSteps: [
		'打开抖音、小红书、快手、B站（哔哩哔哩）或今日头条，找到想要保存的视频或图文',
		'点击作品的分享按钮，选择「复制链接」或「复制分享内容」',
		'回到天天下载网页，粘贴完整分享文本并点击「立即解析」',
		'在结果页可一键下载无水印原画视频、批量保存高清图集、保存封面或复制标题文案'
	],
	faqs: [
		{
			q: '天天下载支持哪些平台的无水印解析？',
			a: '目前支持抖音（视频与图文）、小红书（视频与高清图集）、快手（视频与图集）、B站/哔哩哔哩（高清视频与封面）以及今日头条（视频）的无水印解析与下载。'
		},
		{
			q: '天天下载是否收费、需要注册登录或看广告？',
			a: '完全免费，无需注册登录账号，也没有弹窗广告或激励视频广告，复制分享链接即可直接在线解析下载。'
		},
		{
			q: '无水印下载后会压缩视频或图片的画质吗？',
			a: '不会。工具直接解析平台源站提供的无水印原画视频流和高清原图地址，不做二次转码或画质压缩。'
		},
		{
			q: '除了下载视频，还能下载高清封面和提取文案吗？',
			a: '可以。解析完成后可在详情页切换「封面」保存高清封面原图，切换到「文案」一键复制作品标题与正文内容，也支持复制作者昵称与平台号。'
		},
		{
			q: '手机浏览器或微信里怎么把视频和图片直接保存到相册？',
			a: '网页端兼容电脑浏览器、iOS Safari、Android 浏览器及微信内置浏览器。手机端日常使用时，推荐扫码或微信搜索「天天下载」小程序，可将无水印视频和批量原图直接写入手机系统相册。'
		},
		{
			q: '遇到个别链接解析失败怎么办？',
			a: '先确认原作品未被作者删除或设为仅好友/私密可见；若作品正常但提示失败，通常受平台临时限流影响，等待几秒后重新点击解析即可。'
		}
	],
	footerTitle: '天天下载 · 免费多平台无水印视频与图集解析工具',
	footerDesc: '支持抖音、小红书、快手、B站（哔哩哔哩）、今日头条原画直出，免费无广告、无需登录',
	featureList: [
		'抖音无水印视频、高清封面与图文下载',
		'小红书无水印视频与高清原图集批量提取',
		'快手无水印原画视频与图集下载',
		'B站（哔哩哔哩）高清视频与原图封面解析下载',
		'今日头条高清无水印视频直链提取',
		'一键复制作品标题文案与作者信息'
	]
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
			'免费无广告的抖音去水印在线解析工具，粘贴抖音分享口令或 v.douyin.com 短链，一键提取原画无水印 MP4 视频、高清封面图、多图无水印原图及作品文案，电脑和手机均可直接保存。',
		keywords:
			'抖音去水印, 抖音无水印视频下载, 抖音图文下载, 抖音文案提取, 抖音封面下载, 抖音原画提取, v.douyin.com解析, 抖音去水印网站, 天天下载',
		ogTitle: '抖音去水印 - 免费抖音无水印视频与图文下载',
		ogDescription:
			'粘贴抖音分享口令一键去除平台水印，支持原画 MP4 视频、高清封面、多图笔记与文案免费提取。',
		appName: '天天下载 - 抖音无水印视频与图文下载工具',
		alternateName: '抖音在线去水印解析工具',
		appDescription:
			'免费在线提取抖音无水印原画视频、高清封面、多图图文作品及标题文案，支持直接粘贴抖音 App 分享口令。',
		h1Text: '抖音无水印视频与图文下载',
		headerSubtitle: '抖音原画去水印 · 免费无广告',
		inputPlaceholder: '请粘贴抖音分享口令或 v.douyin.com 短链接（整段粘贴即可）',
		howToName: '如何免费下载抖音无水印视频、图文原图与提取文案',
		tutorialSteps: [
			'打开抖音 App，找到想要保存的视频或图文作品，点击右下角「分享」图标',
			'在分享菜单中点击「复制链接」，获取包含 v.douyin.com 的完整分享口令',
			'回到本页直接粘贴整段口令（无需手动删除汉字），点击「立即解析」',
			'解析后即可下载无水印 MP4 原画视频、批量勾选保存图文原图，或切换标签保存封面与复制文案'
		],
		faqs: [
			{
				q: '粘贴抖音分享口令时，需要把里面的中文删掉吗？',
				a: '不需要。整段抖音分享口令直接粘贴进输入框即可，系统会自动识别并提取其中的 v.douyin.com 链接完成解析。'
			},
			{
				q: '抖音视频去水印后画质会被压缩吗？',
				a: '不会。工具直接解析抖音无水印原画视频地址，保留原始分辨率与帧率，不做二次压制，同时支持高清原图封面单独保存。'
			},
			{
				q: '抖音图文（图集）作品可以批量保存无水印图片吗？',
				a: '支持。解析抖音图文作品后会以网格展示全部高清无水印图片，默认全选，你可以自由勾选需要的图片并一键批量下载。'
			},
			{
				q: '怎么提取抖音视频的标题文案和作者抖音号？',
				a: '解析完成后，在结果页顶部可直接点击复制作者昵称与抖音号，切换到「文案」标签即可一键复制作品标题和完整正文内容。'
			},
			{
				q: '手机上怎么把抖音无水印视频直接保存到相册？',
				a: '手机浏览器可直接点击下载，若使用微信或 iPhone 希望一步存入系统相册，可扫码打开「天天下载」微信小程序，支持一键保存到相册且完全免费无广告。'
			}
		],
		footerTitle: '天天下载 · 免费抖音去水印与图文原图下载工具',
		footerDesc: '粘贴抖音分享口令一键去除水印，原画视频、高清封面、多图原图与文案免费提取',
		featureList: [
			'支持整段抖音分享口令与 v.douyin.com 短链自动识别',
			'提取抖音无水印原画 MP4 视频与高清封面图',
			'支持抖音图文作品多图勾选与无水印原图批量下载',
			'一键复制抖音作品文案、标题、作者昵称与抖音号'
		]
	},
	{
		key: 'xiaohongshu',
		path: '/xiaohongshu',
		platformKey: 'xiaohongshu',
		name: '小红书',
		navLabel: '小红书无水印',
		title: '小红书去水印 - 无水印图集与视频免费下载 | 天天下载',
		description:
			'免费无广告的小红书去水印在线解析下载工具，支持 xhslink.com 短链与笔记分享链接，一键去除右下角水印，批量保存小红书高清无水印原图集、原画视频并提取笔记文案。',
		keywords:
			'小红书去水印, 小红书无水印图集下载, 小红书图片去水印, 小红书原图提取, 小红书视频下载, 小红书文案提取, xhslink解析, 天天下载',
		ogTitle: '小红书去水印 - 免费小红书无水印图集与视频下载',
		ogDescription:
			'粘贴小红书笔记分享链接，一键去除右下角水印，支持高清原图批量保存、无水印视频下载与文案复制。',
		appName: '天天下载 - 小红书无水印图集与视频下载工具',
		alternateName: '小红书在线去水印原图提取工具',
		appDescription:
			'免费解析小红书图文笔记与视频笔记，自动去除平台水印标识，支持高清原图批量勾选保存与正文文案复制。',
		h1Text: '小红书无水印图集与视频下载',
		headerSubtitle: '小红书高清原图提取 · 免费无广告',
		inputPlaceholder: '请粘贴小红书笔记分享内容或 xhslink.com / xiaohongshu.com 链接',
		howToName: '如何免费批量下载小红书无水印原图、视频与笔记文案',
		tutorialSteps: [
			'打开小红书 App 或网页端，进入目标图文/视频笔记，点击右上角「分享」按钮',
			'点击「复制链接」，获取小红书笔记分享文案或 xhslink.com 短链接',
			'返回本页粘贴内容并点击「立即解析」，系统自动识别笔记全部图片或视频',
			'图文笔记支持勾选单张或全选批量保存高清无水印原图，视频笔记可下载原画视频与封面，并可一键复制正文文案'
		],
		faqs: [
			{
				q: '小红书图片右下角的水印能彻底去掉吗？',
				a: '可以。工具直接提取小红书源站无水印原图链接，下载得到的图片不含右下角「小红书」及作者 ID 水印，且画质清晰无裁剪。'
			},
			{
				q: '小红书多图笔记可以一次性批量保存所有原图吗？',
				a: '支持。解析多图笔记后会自动列出全部无水印高清图片并默认全选，你也可以按需勾选其中几张，点击底部按钮即可批量保存。'
			},
			{
				q: '支持提取小红书笔记的标题、正文文案和标签吗？',
				a: '支持。在解析结果页切换到「文案」标签，即可分别点击复制小红书笔记标题与完整正文内容（包含话题标签），省去手动打字整理。'
			},
			{
				q: '小红书视频笔记也能无水印下载吗？',
				a: '可以。除图文笔记外，小红书视频笔记同样支持无水印原画 MP4 下载和高清封面图单独保存。'
			},
			{
				q: '手机上批量存小红书无水印原图怎么最顺手？',
				a: '在手机浏览器可逐张或批量保存；如果想一次性全部存入手机系统相册，可以微信扫码使用「天天下载」微信小程序，授权相册后批量自动写入，同样免费无广告。'
			}
		],
		footerTitle: '天天下载 · 免费小红书去水印原图与视频下载工具',
		footerDesc: '支持小红书图文笔记无水印原图批量保存、视频原画提取与笔记文案一键复制',
		featureList: [
			'支持 xhslink.com 短链与小红书网页笔记链接解析',
			'彻底去除小红书图片水印，支持多图高清原图批量保存',
			'支持小红书视频笔记无水印下载与封面原图提取',
			'一键复制小红书笔记标题、正文内容与作者小红书号'
		]
	},
	{
		key: 'kuaishou',
		path: '/kuaishou',
		platformKey: 'kuaishou',
		name: '快手',
		navLabel: '快手去水印',
		title: '快手去水印 - 原画无水印视频与图集下载 | 天天下载',
		description:
			'免费无广告的快手去水印在线解析下载工具，粘贴快手分享口令或 v.kuaishou.com 短链接，一键去除快手 ID 水印，提取高清原画 MP4 视频、无水印图集、封面原图与作品文案。',
		keywords:
			'快手去水印, 快手无水印视频下载, 快手图集下载, 快手原画解析, 快手封面下载, 快手去水印在线工具, v.kuaishou.com解析, 天天下载',
		ogTitle: '快手去水印 - 免费快手无水印原画视频与图集下载',
		ogDescription:
			'支持快手 App 分享口令一键解析，去除快手水印并免费下载高清原画视频、无水印图集与封面。',
		appName: '天天下载 - 快手无水印视频与图集下载工具',
		alternateName: '快手在线去水印解析工具',
		appDescription:
			'免费解析快手短视频与图集作品，自动去除快手水印标识，提供原画视频下载、封面保存与文案复制。',
		h1Text: '快手无水印视频与图集下载',
		headerSubtitle: '快手原画去水印 · 免费无广告',
		inputPlaceholder: '请粘贴快手分享口令或 v.kuaishou.com 短链接',
		howToName: '如何免费下载快手无水印原画视频与图集作品',
		tutorialSteps: [
			'打开快手或快手极速版 App，找到需要保存的视频或图集作品，点击右侧「分享」箭头',
			'在弹出菜单中选择「复制链接」，复制快手分享口令或 v.kuaishou.com 链接',
			'回到本页直接粘贴分享内容并点击「立即解析」，系统自动获取无水印源文件',
			'点击「下载视频」保存原画无水印 MP4，图集作品可批量勾选下载原图，也可保存封面与复制文案'
		],
		faqs: [
			{
				q: '怎么去除快手视频自带的快手号和 Logo 动态水印？',
				a: '复制快手作品的分享链接后粘贴到本页点击解析，工具会直接获取快手无水印源视频流，下载后的视频不带左上角或右下角快手号水印。'
			},
			{
				q: '快手图文/图集作品支持无水印批量保存吗？',
				a: '支持。快手图集作品解析后会展示全部高清无水印图片，支持一键全选或自由勾选多张图片批量下载。'
			},
			{
				q: '粘贴快手分享口令时需要自己去掉多余文字吗？',
				a: '不用手动处理，整段粘贴即可，解析器会自动从中提取有效的 v.kuaishou.com 或快手网页链接。'
			},
			{
				q: '能单独保存快手视频封面和复制作品文案吗？',
				a: '可以。在结果页点击「封面」可放大预览并一键保存原图封面，点击「文案」可复制作品标题文案，顶部还支持复制作者快手号。'
			},
			{
				q: '快手去水印需要下载软件、注册或看广告吗？',
				a: '不需要。网页端打开即用、完全免费无广告，手机端也支持扫码使用「天天下载」微信小程序直接保存视频到相册。'
			}
		],
		footerTitle: '天天下载 · 免费快手去水印原画视频与图集下载工具',
		footerDesc: '粘贴快手分享链接一键去除水印，原画视频、无水印图集与高清封面免费下载',
		featureList: [
			'支持快手与快手极速版分享口令、v.kuaishou.com 短链解析',
			'去除快手动态 Logo 与快手号水印，原画 MP4 直接下载',
			'支持快手图集作品高清无水印图片批量勾选保存',
			'支持快手视频封面原图保存与文案一键复制'
		]
	},
	{
		key: 'bilibili',
		path: '/bilibili',
		platformKey: 'bilibili',
		name: '哔哩哔哩',
		navLabel: 'B站视频下载',
		title: 'B站视频下载 - 哔哩哔哩高清视频与封面在线解析 | 天天下载',
		description:
			'免费无广告的 B站（哔哩哔哩）视频在线解析下载工具，支持 b23.tv 分享短链、BV 号与网页视频链接，一键在线预览并提取高清 MP4 视频、原图封面与视频简介文案，免客户端永久免费。',
		keywords:
			'B站视频下载, B站视频解析, B站封面下载, 哔哩哔哩视频下载, 哔哩哔哩视频解析, bilibili视频下载, b23.tv解析, BV号视频下载, B站去水印, 天天下载',
		ogTitle: 'B站视频下载 - 免费哔哩哔哩高清视频与封面解析',
		ogDescription:
			'支持 B站/哔哩哔哩分享链接、b23.tv 短链与 BV 网址一键解析，在线预览并下载高清视频、原图封面与文案。',
		appName: '天天下载 - B站（哔哩哔哩）高清视频解析下载工具',
		alternateName: 'B站在线视频与封面提取工具',
		appDescription:
			'免费解析 B站（哔哩哔哩）视频链接，支持在线播放预览、高清 MP4 视频下载、原图封面保存及视频简介文案复制。',
		h1Text: 'B站（哔哩哔哩）高清视频与封面下载',
		headerSubtitle: 'B站视频与封面解析 · 免费无广告',
		inputPlaceholder: '请粘贴 B站 / 哔哩哔哩视频链接、b23.tv 短链或含 BV 号的分享文本',
		howToName: '如何免费在线下载 B站（哔哩哔哩）高清视频与原图封面',
		tutorialSteps: [
			'打开 B站（哔哩哔哩）App 或电脑网页端，进入想保存的视频播放页',
			'在 App 点击「分享 - 复制链接」获取 b23.tv 短链，或在浏览器复制包含 BV 号的视频网址',
			'回到本页粘贴链接并点击「立即解析」，稍等片刻即可在线预览视频与封面',
			'点击「下载视频」保存高清 MP4，也可切换「封面」保存高清原图封面或切换「文案」复制标题简介'
		],
		faqs: [
			{
				q: '支持哪些格式的 B站（哔哩哔哩）视频链接？',
				a: '支持 B站 App 复制的 b23.tv 分享短链、整段分享文本以及电脑端 bilibili.com/video/BV... 网页视频链接。'
			},
			{
				q: '可以单独下载 B站视频的高清原图封面吗？',
				a: '可以。解析完成后在详情页点击「封面」标签即可查看视频高清封面原图，支持大图预览和一键直接保存。'
			},
			{
				q: '怎么复制 B站视频的标题、简介文案和 UP 主 UID？',
				a: '解析结果页顶部支持一键复制 UP 主昵称与 B站 UID，切换到「文案」标签即可分别复制视频标题和完整简介内容。'
			},
			{
				q: '在线下载 B站高清视频有文件大小限制吗？',
				a: '常规中短视频可直接流畅预览并一键下载保存；若单个超长视频体积超出在线直下上限，页面会明确提示，避免长时间卡死或下载失败。'
			},
			{
				q: '下载 B站视频需要登录账号、安装软件或看广告吗？',
				a: '无需登录 B站账号，也不用安装任何客户端或浏览器插件，网页端和「天天下载」微信小程序均可免费无广告使用。'
			}
		],
		footerTitle: '天天下载 · 免费 B站（哔哩哔哩）高清视频与封面解析工具',
		footerDesc: '支持 b23.tv 短链与 BV 网址一键解析，高清 MP4 视频、原图封面与简介文案免费提取',
		featureList: [
			'支持 B站 App 分享短链（b23.tv）与 BV 号网页视频链接',
			'支持 B站高清 MP4 视频在线播放预览与一键下载',
			'支持单独提取并保存 B站视频高清原图封面',
			'一键复制 B站视频标题、简介文案、UP 主昵称与 UID'
		]
	},
	{
		key: 'toutiao',
		path: '/toutiao',
		platformKey: 'toutiao',
		name: '今日头条',
		navLabel: '今日头条视频下载',
		title: '今日头条视频下载 - 高清无水印视频提取 | 天天下载',
		description:
			'免费无广告的今日头条视频在线解析下载工具，粘贴今日头条或西瓜视频分享链接，一键提取高清无水印 MP4 视频直链、高清封面原图与标题文案，电脑和手机浏览器均可快速保存。',
		keywords:
			'今日头条视频下载, 今日头条去水印, 头条视频解析, 西瓜视频下载, 头条无水印视频提取, 今日头条封面下载, 天天下载',
		ogTitle: '今日头条视频下载 - 免费头条高清视频无水印提取',
		ogDescription:
			'粘贴今日头条或西瓜视频分享链接，一键解析高清无水印视频直链、封面原图与文案，免费保存到本地。',
		appName: '天天下载 - 今日头条高清视频解析下载工具',
		alternateName: '今日头条无水印视频提取工具',
		appDescription:
			'免费在线提取今日头条与西瓜视频的高清无水印 MP4 视频、原图封面与作品文案，免登录免客户端。',
		h1Text: '今日头条高清无水印视频下载',
		headerSubtitle: '头条视频无水印提取 · 免费无广告',
		inputPlaceholder: '请粘贴今日头条或西瓜视频分享链接',
		howToName: '如何免费下载今日头条高清无水印视频与封面图',
		tutorialSteps: [
			'打开今日头条或西瓜视频 App，找到想要下载的视频内容并点击「分享」按钮',
			'选择「复制链接」获取视频分享地址或完整分享文本',
			'返回本页粘贴链接并点击「立即解析」，系统自动解析高清无水印视频源地址',
			'点击「下载视频」即可保存高清 MP4 到本地，同时支持下载视频封面与复制标题文案'
		],
		faqs: [
			{
				q: '怎么把今日头条里的视频无水印保存到手机或电脑？',
				a: '在今日头条中点击视频下方的「分享 - 复制链接」，粘贴到本页点击「立即解析」，即可直接下载高清无水印 MP4 视频到本地或手机相册。'
			},
			{
				q: '支持西瓜视频和今日头条短视频链接解析吗？',
				a: '支持。包括今日头条常见视频分享短链、头条号长短视频以及西瓜视频分享链接，整段粘贴即可自动识别解析。'
			},
			{
				q: '今日头条视频下载后是原画清晰度吗，有没有水印？',
				a: '工具优先提取平台源站的高清无水印视频直链，保留原始画质与音频清晰度，不叠加第三方水印。'
			},
			{
				q: '可以同时提取头条视频的封面图和标题文案吗？',
				a: '可以。在结果页切换「封面」可放大预览并一键保存视频原图封面，切换「文案」可一键复制标题与正文介绍。'
			},
			{
				q: '使用今日头条视频下载工具需要注册、收费或看广告吗？',
				a: '不需要。网页端和「天天下载」微信小程序全部永久免费、无需注册登录且无广告，手机端扫码用小程序存相册更方便。'
			}
		],
		footerTitle: '天天下载 · 免费今日头条与西瓜视频无水印下载工具',
		footerDesc: '粘贴今日头条分享链接一键提取高清无水印视频、原图封面与标题文案，永久免费',
		featureList: [
			'支持今日头条分享短链与西瓜视频链接自动解析',
			'提取高清无水印 MP4 视频直链，支持在线预览与高速下载',
			'支持单独保存今日头条视频高清原图封面',
			'一键复制视频标题文案与作者头条号信息'
		]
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
	const websiteId = `${siteOrigin}/#website`
	const graph = [
		{
			'@type': 'WebSite',
			'@id': websiteId,
			name: HOME_SEO.appName,
			alternateName: HOME_SEO.alternateName,
			url: `${siteOrigin}/`,
			inLanguage: 'zh-CN'
		},
		{
			'@type': 'WebApplication',
			name: seo.appName,
			alternateName: seo.alternateName,
			url: canonicalUrl,
			isPartOf: {
				'@id': websiteId
			},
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
		bing: (process.env.SEO_BING_VERIFY || 'E93104623979C4D06290F63921719E9C').trim(),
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
