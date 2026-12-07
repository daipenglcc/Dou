const axios = require('axios')

const DEFAULT_EDGE_FETCH_URL = 'https://download.vues.cn/api/edge-fetch'
const DEFAULT_EDGE_FETCH_TOKEN = 'dou-edge-fetch-v1'

function getEdgeFetchConfig() {
	return {
		disabled: process.env.EDGE_FETCH_DISABLED === '1',
		url: process.env.EDGE_FETCH_URL || DEFAULT_EDGE_FETCH_URL,
		token: process.env.EDGE_FETCH_TOKEN || DEFAULT_EDGE_FETCH_TOKEN
	}
}

function isEdgeFetchEnabled() {
	return !getEdgeFetchConfig().disabled
}

/**
 * 通过 Cloudflare Worker 受限白名单中继抓取目标网页/接口文本（切换出口 IP 池，零解析逻辑重复）
 * @param {string} targetUrl - 目标 URL（必须在 Worker ALLOWED_FETCH_HOST_SUFFIXES 白名单内）
 * @param {Object} options - 请求头与超时配置
 * @returns {Promise<{status: number, data: string, finalUrl: string, contentType: string}>}
 */
async function edgeFetchText(targetUrl, { headers = {}, timeoutMs = 8000 } = {}) {
	const cfg = getEdgeFetchConfig()
	if (cfg.disabled) {
		throw new Error('边缘中继已禁用')
	}

	const resp = await axios.post(
		cfg.url,
		{
			url: targetUrl,
			headers,
			timeoutMs: Math.min(timeoutMs, 9500)
		},
		{
			headers: {
				'Content-Type': 'application/json',
				'X-Edge-Token': cfg.token
			},
			timeout: timeoutMs + 2500,
			validateStatus: () => true
		}
	)

	if (resp.status !== 200 || !resp.data?.success) {
		throw new Error(resp.data?.error || `边缘中继返回异常 (HTTP ${resp.status})`)
	}

	return {
		status: resp.data.status || 200,
		location: resp.data.location || '',
		data: typeof resp.data.body === 'string' ? resp.data.body : '',
		finalUrl: resp.data.finalUrl || targetUrl,
		contentType: resp.data.contentType || ''
	}
}

/**
 * 通过 Cloudflare Worker 边缘节点轻量展开短链 302 Location（不下载落地页 HTML）
 * @param {string} startUrl - 初始短链
 * @param {Object} options - 请求头、超时与最大跳数
 * @returns {Promise<string>} 展开后的真实链接
 */
async function edgeResolveRedirectUrl(
	startUrl,
	{ headers = {}, timeoutMs = 5000, maxHops = 2, stopWhen = null } = {}
) {
	const cfg = getEdgeFetchConfig()
	if (cfg.disabled) return startUrl

	let currentUrl = startUrl
	for (let i = 0; i < maxHops; i++) {
		if (typeof stopWhen === 'function' && stopWhen(currentUrl)) {
			break
		}
		try {
			const resp = await axios.post(
				cfg.url,
				{
					url: currentUrl,
					headers,
					redirect: 'manual',
					timeoutMs: Math.min(timeoutMs, 8000)
				},
				{
					headers: {
						'Content-Type': 'application/json',
						'X-Edge-Token': cfg.token
					},
					timeout: timeoutMs + 2500,
					validateStatus: () => true
				}
			)
			const data = resp.data
			if (
				resp.status === 200 &&
				data?.success &&
				[301, 302, 303, 307, 308].includes(data.status) &&
				data.location
			) {
				currentUrl = new URL(data.location, currentUrl).toString()
				if (typeof stopWhen === 'function' && stopWhen(currentUrl)) {
					break
				}
			} else {
				break
			}
		} catch {
			break
		}
	}
	return currentUrl
}

module.exports = {
	isEdgeFetchEnabled,
	edgeFetchText,
	edgeResolveRedirectUrl
}
