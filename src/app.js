require('dotenv').config({ path: '.env.local' })
require('dotenv').config()
const Koa = require('koa')
const Router = require('koa-router')
const bodyParser = require('koa-bodyparser')
const views = require('koa-views')
const serve = require('koa-static')
const fs = require('fs')
const path = require('path')
const cron = require('node-cron')
const videoRouter = require('./routes/video')
const { initDB, closeDB } = require('./utils/db')
const { startDirectDomainsAutoRefresh } = require('./utils/directDomains')
const { runHealthCheckAndNotify } = require('./utils/healthCheck')
const { backupDatabaseAndEmail } = require('./utils/dbBackup')
const { getMpConfig } = require('./utils/mpConfig')
const { EXAMPLE_LINKS } = require('./utils/examples')
const {
	PLATFORM_SEO_LIST,
	SEO_NAV_LINKS,
	SITEMAP_URLS,
	getSeoPage,
	buildJsonLd,
	getSiteVerificationMeta
} = require('./utils/seoConfig')

const IS_PROD = process.env.NODE_ENV === 'production'
const PUBLIC_DIR = path.join(__dirname, '../public')

function computeAssetVersion() {
	const files = [path.join(PUBLIC_DIR, 'css/index.css'), path.join(PUBLIC_DIR, 'js/index.js')]
	let latestMtime = 0
	for (const f of files) {
		try {
			const m = Math.floor(fs.statSync(f).mtimeMs)
			if (m > latestMtime) latestMtime = m
		} catch {
			// ignore
		}
	}
	return latestMtime ? latestMtime.toString(36) : '20261228v11'
}

const PROD_ASSET_VERSION = computeAssetVersion()
const getAssetVersion = () => (IS_PROD ? PROD_ASSET_VERSION : computeAssetVersion())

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
				path: `/${item.platform}`,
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
app.use(async (ctx, next) => {
	await next()
	if (ctx.status === 200 && /^\/(?:css|js|images)\//.test(ctx.path)) {
		if (IS_PROD && ctx.query.v) {
			ctx.set('Cache-Control', 'public, max-age=31536000, immutable')
		} else if (!IS_PROD) {
			ctx.set('Cache-Control', 'no-cache')
		}
	}
})
app.use(serve(PUBLIC_DIR, { maxage: IS_PROD ? 7 * 24 * 60 * 60 * 1000 : 0 }))
app.use(bodyParser())

function getCanonicalOrigin(ctx) {
	const host = String(ctx.host || '').toLowerCase()
	if (!host || host.includes('localhost') || /^\d+\.\d+\.\d+\.\d+(?::\d+)?$/.test(host)) {
		return 'https://douyin.vues.cn'
	}
	return ctx.origin || 'https://douyin.vues.cn'
}

async function renderLandingPage(ctx, platformKey = null) {
	const seo = getSeoPage(platformKey)
	if (!seo) {
		ctx.status = 404
		return
	}
	if (seo.path !== '/' && ctx.path.endsWith('/')) {
		ctx.status = 301
		ctx.redirect(seo.path + (ctx.querystring ? `?${ctx.querystring}` : ''))
		return
	}
	const mpConfig = getMpConfig()
	const siteOrigin = getCanonicalOrigin(ctx)
	const exampleGroups = groupExamplesForView(EXAMPLE_LINKS, mpConfig.platforms)
	const initialStateJson = JSON.stringify({
		mpConfig: {
			platforms: (mpConfig.platforms || []).map((p) => ({
				key: p.key,
				name: p.name,
				icon: p.icon
			})),
			dialogTitle: mpConfig.dialogTitle,
			dialogSections: mpConfig.dialogSections
		}
	}).replace(/</g, '\\u003c')

	ctx.set('Vary', 'Accept-Encoding')
	await ctx.render('index/index', {
		seo,
		canonicalUrl: `${siteOrigin}${seo.path}`,
		siteOrigin,
		shareImageUrl: mpConfig.share.imageUrl,
		jsonLdJson: buildJsonLd(seo, siteOrigin),
		verification: getSiteVerificationMeta(),
		seoNavLinks: SEO_NAV_LINKS,
		mpConfig,
		exampleGroups,
		initialStateJson,
		assetVersion: getAssetVersion()
	})
}

router.get('/', (ctx) => renderLandingPage(ctx, null))

PLATFORM_SEO_LIST.forEach((item) => {
	router.get(item.path, (ctx) => renderLandingPage(ctx, item.key))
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
	ctx.set('Cache-Control', 'public, max-age=86400')
	ctx.body = `User-agent: *
Allow: /
Disallow: /api/
Disallow: /domain-stats
Sitemap: ${siteOrigin}/sitemap.xml`
})

router.get('/sitemap.xml', (ctx) => {
	const siteOrigin = getCanonicalOrigin(ctx)
	ctx.type = 'application/xml; charset=utf-8'
	ctx.set('Cache-Control', 'public, max-age=3600')
	const urlNodes = SITEMAP_URLS.map(
		(u) => `  <url>
    <loc>${siteOrigin}${u.path}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
	).join('\n')
	ctx.body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlNodes}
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
