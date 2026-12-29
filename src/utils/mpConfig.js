/**
 * 微信小程序远程统一配置（一处维护，免发版热更新）
 * Cloudflare Worker 已透传回源主站，修改本文件后无需再同步 cf-worker/worker.js
 */

const MP_CONFIG = {
	// 可选顶部公告（留空不显示；支持通过环境变量 MP_NOTICE 动态覆盖）
	notice: '如遇解析失败，可能受平台限流影响，稍后重试即可',
	// 首页文案
	subtitle: '无水印下载 · 永久免费使用',
	inputPlaceholder: '请粘贴抖音、快手、小红书、哔哩哔哩、今日头条的分享内容或链接',
	multiPlatformDesc: '支持解析抖音、快手、小红书、哔哩哔哩、今日头条分享链接',
	// 支持的平台列表（新增/调整平台无需重发小程序，新平台 icon 可填完整 https 图片链接）
	platforms: [
		{ key: 'douyin', name: '抖音', icon: '/images/app/douyin.svg' },
		{ key: 'kuaishou', name: '快手', icon: '/images/app/kuaishou.svg' },
		{ key: 'xiaohongshu', name: '小红书', icon: '/images/app/xiaohongshu.svg' },
		{ key: 'bilibili', name: '哔哩哔哩', icon: '/images/app/bilibili.svg' },
		{ key: 'toutiao', name: '今日头条', icon: '/images/app/toutiao.svg' }
	],
	// 使用教程步骤
	tutorialSteps: [
		'打开抖音、快手、小红书、哔哩哔哩或今日头条，找到想要的视频或图文',
		'点击分享按钮，选择「复制链接」或「复制分享内容」',
		'返回小程序，粘贴链接并点击解析',
		'视频点击「下载视频」保存到相册，图片可批量选择下载'
	],
	// 首页常见问题（免发版热更新）
	faqs: [
		{
			q: '天天下载支持哪些平台的无水印解析？',
			a: '目前支持抖音（视频与图文）、小红书（视频与图集）、快手（视频与图集）、哔哩哔哩（视频）以及今日头条（视频）的无水印解析与下载。'
		},
		{
			q: '天天下载是否收费或需要注册登录？',
			a: '完全免费，无需注册或登录账号，复制分享链接即可直接在线解析下载。'
		},
		{
			q: '保存视频或图片需要什么权限？',
			a: '首次保存时会请求「保存到相册」授权，允许后即可将原画视频和高清无水印图片直接存入手机相册。'
		}
	],
	// 工具说明弹窗
	dialogTitle: '工具说明',
	dialogSections: [
		'支持解析抖音、快手、小红书、哔哩哔哩、今日头条等平台的视频/图文链接，无水印下载。',
		'本工具永久免费使用，无任何隐藏收费，也不提供付费解锁功能。如遇索要费用的行为，请勿相信。',
		'我们仅将您粘贴的链接发送至解析服务器获取下载地址，不会收集、存储您的任何个人信息。解析服务器不保留任何请求日志。',
		'如有问题或建议，请联系 youhuabujianye@gmail.com'
	],
	// 首页分享配置
	share: {
		title: '多平台视频/图集无水印保存，免费不用看广告',
		imageUrl: 'https://daipeng2020.oss-cn-beijing.aliyuncs.com/douyin/share-v2.jpeg'
	},
	// 网络与并发控制参数
	parseTimeoutMs: 15000,
	downloadTimeoutMs: 180000,
	imageConcurrency: 3
}

function getMpConfig() {
	const notice =
		typeof process.env.MP_NOTICE === 'string' && process.env.MP_NOTICE.trim()
			? process.env.MP_NOTICE.trim()
			: MP_CONFIG.notice
	return {
		...MP_CONFIG,
		notice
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

module.exports = {
	MP_CONFIG,
	getMpConfig,
	getPlatformMeta
}
