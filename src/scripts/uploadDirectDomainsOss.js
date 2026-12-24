const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execSync } = require('child_process')
const axios = require('axios')
const dotenv = require('dotenv')

dotenv.config({ path: path.resolve(__dirname, '../../.env.local') })
dotenv.config({ path: path.resolve(__dirname, '../../.env') })

const JSON_REL_PATH = 'config/direct-domains.json'
const JSON_FILE_PATH = path.resolve(__dirname, '../../', JSON_REL_PATH)
const OBJECT_NAME = 'direct-domains.json'
const CONTENT_TYPE = 'application/json; charset=utf-8'

function getOssConfig() {
	const region = (process.env.OSS_REGION || 'oss-cn-beijing').trim()
	const bucket = (process.env.OSS_BUCKET || 'daipeng2020').trim()
	const prefix = (process.env.OSS_DIRECT_DOMAINS_PREFIX || 'douyin/config').replace(
		/^\/+|\/+$/g,
		''
	)
	const accessKeyId = (process.env.OSS_ACCESS_KEY_ID || '').trim()
	const accessKeySecret = (process.env.OSS_ACCESS_KEY_SECRET || '').trim()

	if (!accessKeyId || !accessKeySecret) {
		throw new Error(
			'缺少阿里云 OSS 密钥配置，请在本地 .env.local 中配置 OSS_ACCESS_KEY_ID 和 OSS_ACCESS_KEY_SECRET'
		)
	}

	return { region, bucket, prefix, accessKeyId, accessKeySecret }
}

function signOssPut({ bucket, objectKey, contentType, date, accessKeyId, accessKeySecret }) {
	const stringToSign = `PUT\n\n${contentType}\n${date}\n/${bucket}/${objectKey}`
	const signature = crypto
		.createHmac('sha1', accessKeySecret)
		.update(stringToSign)
		.digest('base64')
	return `OSS ${accessKeyId}:${signature}`
}

function isFileStaged() {
	try {
		const out = execSync(`git diff --cached --name-only -- "${JSON_REL_PATH}"`, {
			encoding: 'utf8'
		}).trim()
		return Boolean(out)
	} catch {
		return false
	}
}

function validateDomainsJson(rawText) {
	const parsed = JSON.parse(rawText)
	if (!Array.isArray(parsed) || parsed.length === 0) {
		throw new Error(`${JSON_REL_PATH} 必须是非空 JSON 数组`)
	}
	for (const item of parsed) {
		if (typeof item !== 'string' || !item.trim() || !item.includes('.')) {
			throw new Error(`发现非法域名项: ${JSON.stringify(item)}`)
		}
	}
	return parsed
}

async function putJsonToOss(bodyBuffer, config) {
	const objectKey = config.prefix ? `${config.prefix}/${OBJECT_NAME}` : OBJECT_NAME
	const date = new Date().toUTCString()
	const authorization = signOssPut({
		bucket: config.bucket,
		objectKey,
		contentType: CONTENT_TYPE,
		date,
		accessKeyId: config.accessKeyId,
		accessKeySecret: config.accessKeySecret
	})

	const url = `https://${config.bucket}.${config.region}.aliyuncs.com/${objectKey}`
	await axios.put(url, bodyBuffer, {
		headers: {
			Date: date,
			'Content-Type': CONTENT_TYPE,
			'Cache-Control': 'no-cache',
			Authorization: authorization
		},
		maxBodyLength: Infinity,
		timeout: 15000
	})

	return { url, sizeKB: (bodyBuffer.length / 1024).toFixed(2) }
}

async function notifyServerRefresh() {
	const refreshBase = (
		process.env.DIRECT_DOMAINS_REFRESH_URL || 'https://douyin.vues.cn/api/direct-domains'
	).trim()
	if (!refreshBase || refreshBase.toLowerCase() === 'off') return
	try {
		const sep = refreshBase.includes('?') ? '&' : '?'
		const rand = Math.random().toString(36).slice(2, 8)
		const resp = await axios.get(`${refreshBase}${sep}refresh=1&t=${Date.now()}&r=${rand}`, {
			timeout: 8000,
			validateStatus: () => true
		})
		if (resp.status === 200 && resp.data?.success) {
			const count = Array.isArray(resp.data.data) ? resp.data.data.length : '?'
			console.log(`🔄 已通知线上服务热刷新白名单成功（当前共 ${count} 个域名）`)
		} else {
			console.warn(`⚠️  线上热刷新返回 HTTP ${resp.status}，服务端将在 5 分钟内自动同步`)
		}
	} catch (err) {
		console.warn(`⚠️  通知线上热刷新失败（${err.message}），服务端将在 5 分钟内自动同步`)
	}
}

async function run() {
	const onlyStaged = process.argv.includes('--only-staged')
	if (onlyStaged && !isFileStaged()) {
		return
	}

	const rawText = fs.readFileSync(JSON_FILE_PATH, 'utf8')
	const list = validateDomainsJson(rawText)
	const config = getOssConfig()

	console.log(`☁️  正在同步 ${JSON_REL_PATH}（${list.length} 个域名）到阿里云 OSS...`)
	const { url, sizeKB } = await putJsonToOss(Buffer.from(rawText, 'utf8'), config)
	console.log(`✅ OSS 上传成功 (${sizeKB} KB) -> ${url}`)

	await notifyServerRefresh()
}

run().catch((err) => {
	const status = err.response?.status
	const detail = err.response?.data || err.message
	console.error(`❌ OSS 同步失败${status ? ` (HTTP ${status})` : ''}:`, detail)
	process.exit(1)
})
