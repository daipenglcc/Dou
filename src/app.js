require('dotenv').config({ path: '.env.local' })
require('dotenv').config()
const Koa = require('koa')
const Router = require('koa-router')
const bodyParser = require('koa-bodyparser')
const views = require('koa-views')
const serve = require('koa-static')
const path = require('path')
const cron = require('node-cron')
const videoRouter = require('./routes/video')
const { initDB, closeDB } = require('./utils/db')
const { startDirectDomainsAutoRefresh } = require('./utils/directDomains')
const { runHealthCheckAndNotify } = require('./utils/healthCheck')
const { backupDatabaseAndEmail } = require('./utils/dbBackup')
const { getMpConfig } = require('./utils/mpConfig')
const { EXAMPLE_LINKS } = require('./utils/examples')

const ASSET_VERSION = '20261228v3'

function groupExamplesForView(list, platforms = []) {
	const iconMap = {}
	;(platforms || []).forEach((p) => {
		if (p && p.key && p.icon) iconMap[p.key] = p.icon
	})
	const map = {}
	const groups = []
	;(list || []).forEach((item) => {
		if (!map[item.platform]) {
			map[item.platform] = {
				platform: item.platform,
				platformName: item.platformName || item.platform,
				icon: iconMap[item.platform] || `/images/app/${item.platform}.svg`,
				items: []
			}
			groups.push(map[item.platform])
		}
		map[item.platform].items.push({
			type: item.type,
			shortLabel: item.type === 'image' ? '图片' : '视频',
			label: item.label,
			text: item.text
		})
	})
	return groups
}

const app = new Koa()
app.proxy = true
const router = new Router()

initDB().catch((e) => console.error('[DB Init Warning]', e.message))

app.use(views(path.join(__dirname, 'views'), { extension: 'ejs' }))
app.use(serve(path.join(__dirname, '../public')))
app.use(bodyParser())

function getCanonicalOrigin(ctx) {
	const host = String(ctx.host || '').toLowerCase()
	if (!host || host.includes('localhost') || /^\d+\.\d+\.\d+\.\d+(?::\d+)?$/.test(host)) {
		return 'https://douyin.vues.cn'
	}
	return ctx.origin || 'https://douyin.vues.cn'
}

router.get('/', async (ctx) => {
	const mpConfig = getMpConfig()
	const exampleGroups = groupExamplesForView(EXAMPLE_LINKS, mpConfig.platforms)
	const webTutorialSteps = (mpConfig.tutorialSteps || []).map((step) =>
		String(step)
			.replace(/小程序/g, '网页')
			.replace(/相册/g, '本地')
	)
	const initialStateJson = JSON.stringify({ mpConfig, exampleGroups }).replace(/</g, '\\u003c')
	await ctx.render('index/index', {
		title: '天天下载 - 免费抖音小红书快手B站今日头条无水印视频解析下载工具',
		siteOrigin: getCanonicalOrigin(ctx),
		shareImageUrl: mpConfig.share.imageUrl,
		mpConfig,
		exampleGroups,
		webTutorialSteps,
		initialStateJson,
		assetVersion: ASSET_VERSION
	})
})

router.get('/domain-stats', async (ctx) => {
	ctx.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
	await ctx.render('stats/domains', {
		title: '域名碰撞与规律统计 - 天天下载'
	})
})

router.get('/robots.txt', (ctx) => {
	const siteOrigin = getCanonicalOrigin(ctx)
	ctx.type = 'text/plain; charset=utf-8'
	ctx.body = `User-agent: *
Allow: /
Disallow: /api/
Disallow: /domain-stats
Sitemap: ${siteOrigin}/sitemap.xml`
})

router.get('/sitemap.xml', (ctx) => {
	const siteOrigin = getCanonicalOrigin(ctx)
	const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
	ctx.type = 'application/xml; charset=utf-8'
	ctx.body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${siteOrigin}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>`
})

router.use('/api', videoRouter.routes())
app.use(router.routes()).use(router.allowedMethods())

let healthCheckTask = null
let dbBackupTask = null
const PORT = process.env.PORT || 7777
const server = app.listen(PORT, '0.0.0.0', () => {
	console.log(`Server is running on port ${PORT}`)
	startDirectDomainsAutoRefresh()

	const enableCron =
		process.env.ENABLE_SCHEDULER !== 'false' &&
		(process.env.ENABLE_SCHEDULER === 'true' || process.env.NODE_ENV === 'production')
	const cronExpr = (process.env.HEALTH_CHECK_CRON || '0 15 * * *').trim()
	const backupCronExpr = (process.env.DB_BACKUP_CRON || '0 3 * * *').trim()

	if (enableCron && cron.validate(cronExpr)) {
		healthCheckTask = cron.schedule(
			cronExpr,
			() => {
				runHealthCheckAndNotify().catch((e) =>
					console.error('[healthCheck] 定时自检失败:', e.message)
				)
			},
			{ timezone: 'Asia/Shanghai' }
		)
		console.log(`每日解析自检定时任务已启动：[${cronExpr}]（Asia/Shanghai）`)
	}

	if (enableCron && cron.validate(backupCronExpr)) {
		dbBackupTask = cron.schedule(
			backupCronExpr,
			() => {
				backupDatabaseAndEmail().catch((e) =>
					console.error('[dbBackup] 定时备份发送失败:', e.message)
				)
			},
			{ timezone: 'Asia/Shanghai' }
		)
		console.log(`每日数据库邮件备份任务已启动：[${backupCronExpr}]（Asia/Shanghai）`)
	}
})
server.setTimeout(10 * 60 * 1000)

const shutdown = (signal) => {
	console.log(`收到 ${signal}，正在关闭服务...`)
	if (healthCheckTask) healthCheckTask.stop()
	if (dbBackupTask) dbBackupTask.stop()
	server.close(() => {
		closeDB()
		process.exit(0)
	})
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

module.exports = app
