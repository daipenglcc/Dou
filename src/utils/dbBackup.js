const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')
const { getDB, query: dbQuery } = require('./db')
const { transporter, MAIL_FROM, REPORT_EMAIL } = require('./mailer')

const MAX_ATTACHMENT_BYTES = 45 * 1024 * 1024

function formatBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function getBeijingDateParts() {
	const bj = new Date(Date.now() + 8 * 3600000)
	const iso = bj.toISOString()
	return {
		dateStr: iso.slice(0, 10),
		timeStr: `${iso.slice(0, 10)} ${iso.slice(11, 19)}`
	}
}

/**
 * 使用 SQLite VACUUM INTO 生成一致性单文件热快照，经 gzip 压缩后发送到告警邮箱
 * @param {{ dryRun?: boolean }} options
 */
async function backupDatabaseAndEmail({ dryRun = false } = {}) {
	const db = getDB()
	const { dateStr, timeStr } = getBeijingDateParts()
	const tmpSnapshotPath = path.join(os.tmpdir(), `dou-backup-${dateStr}-${Date.now()}.sqlite`)

	try {
		const escapedPath = tmpSnapshotPath.replace(/'/g, "''")
		db.exec(`VACUUM INTO '${escapedPath}'`)

		const rawBuffer = fs.readFileSync(tmpSnapshotPath)
		const gzBuffer = zlib.gzipSync(rawBuffer, { level: 9 })

		const [prRes, fbRes] = await Promise.all([
			dbQuery('SELECT COUNT(*) AS c FROM parse_records'),
			dbQuery('SELECT COUNT(*) AS c FROM proxy_fallback_domains')
		])
		const parseCount = prRes?.rows?.[0]?.c ?? 0
		const fallbackCount = fbRes?.rows?.[0]?.c ?? 0

		const filename = `dou-backup-${dateStr}.sqlite.gz`
		const summary = {
			dateStr,
			timeStr,
			filename,
			rawSize: rawBuffer.length,
			gzSize: gzBuffer.length,
			parseCount,
			fallbackCount
		}

		if (dryRun) {
			return { success: true, dryRun: true, ...summary }
		}

		if (gzBuffer.length > MAX_ATTACHMENT_BYTES) {
			await transporter.sendMail({
				from: `"Dou 数据库备份" <${MAIL_FROM}>`,
				to: REPORT_EMAIL,
				subject: `[Dou] 数据库备份体积超限告警 ${dateStr}`,
				text: [
					`备份时间：${timeStr}（北京时间）`,
					`原始大小：${formatBytes(rawBuffer.length)}`,
					`压缩后大小：${formatBytes(gzBuffer.length)}（超过邮箱附件上限 ${formatBytes(MAX_ATTACHMENT_BYTES)}）`,
					`parse_records：${parseCount} 条`,
					`proxy_fallback_domains：${fallbackCount} 条`,
					'请登录服务器手动归档或清理历史解析记录。'
				].join('\n')
			})
			return { success: false, reason: 'attachment_too_large', ...summary }
		}

		await transporter.sendMail({
			from: `"Dou 数据库备份" <${MAIL_FROM}>`,
			to: REPORT_EMAIL,
			subject: `[Dou] 数据库每日备份 ${dateStr}（解析记录 ${parseCount} 条）`,
			text: [
				`备份时间：${timeStr}（北京时间）`,
				`附件名称：${filename}`,
				`原始大小：${formatBytes(rawBuffer.length)}`,
				`压缩大小：${formatBytes(gzBuffer.length)}`,
				`parse_records：${parseCount} 条`,
				`proxy_fallback_domains：${fallbackCount} 条`,
				'',
				'附件说明：本压缩包为已合并 WAL 日志的完整单文件 SQLite 快照，恢复时不需要额外的 -wal 或 -shm 文件。',
				'',
				'恢复方法：',
				`1. 解压附件：gunzip ${filename}（得到 dou-backup-${dateStr}.sqlite）`,
				'2. 改名为 dou.sqlite，放回 data/ 目录即可直接使用（无需额外 -wal 或 -shm 文件）。',
				'3. 若恢复到线上服务器：先 docker stop dou-api，删除旧的 dou.sqlite-wal / dou.sqlite-shm，将新 dou.sqlite 覆盖到 /www/wwwroot/Dou/data/dou.sqlite 后执行 docker start dou-api。'
			].join('\n'),
			attachments: [
				{
					filename,
					content: gzBuffer,
					contentType: 'application/gzip'
				}
			]
		})

		console.log(
			`[dbBackup] 备份邮件发送成功 -> ${REPORT_EMAIL} (${filename}, ${formatBytes(gzBuffer.length)})`
		)
		return { success: true, ...summary }
	} finally {
		if (fs.existsSync(tmpSnapshotPath)) {
			try {
				fs.unlinkSync(tmpSnapshotPath)
			} catch {
				// ignore
			}
		}
	}
}

module.exports = {
	backupDatabaseAndEmail
}
