/**
 * 解析记录权限与标识展示统一配置（后端单一维护点，免小程序发版）
 * 后续调整特权 OpenID 或任意显示开关，直接改下方 RECORDS_POLICY 即可生效
 */

const RECORDS_POLICY = {
	// 特权微信 OpenID 列表（可查看全量解析记录、来源标签与本人标识）
	adminOpenids: ['obb9c16_q4N-aZ1mHu26hfvEp3Pk'],
	// 权限范围：'self'（普通用户仅看自己，特权看全量）| 'all'（全员看全量）
	scopeMode: 'self',
	// 来源标签（小程序 / 网页端）可见范围：'admin'（仅特权可见）| 'all'（全员可见）| 'off'（全部隐藏）
	showSourceTag: 'admin',
	// 特权账号看全量记录时，是否标记自己解析的内容
	showMineTag: true,
	// 本人标识文字
	mineTagText: '我的'
}

function parseOpenidList(input) {
	if (Array.isArray(input)) {
		return input.map((v) => String(v || '').trim()).filter(Boolean)
	}
	if (typeof input === 'string') {
		return input
			.split(/[\s,;]+/)
			.map((v) => v.trim())
			.filter(Boolean)
	}
	return []
}

function parseBool(val, fallback) {
	if (typeof val === 'boolean') return val
	if (typeof val === 'string') {
		const lower = val.trim().toLowerCase()
		if (['true', '1', 'yes', 'on'].includes(lower)) return true
		if (['false', '0', 'no', 'off'].includes(lower)) return false
	}
	return fallback
}

function normalizeScopeMode(val) {
	return String(val || '')
		.trim()
		.toLowerCase() === 'all'
		? 'all'
		: 'self'
}

function normalizeShowSourceTag(val) {
	const lower = String(val || '')
		.trim()
		.toLowerCase()
	if (lower === 'all' || lower === 'off' || lower === 'admin') return lower
	return 'admin'
}

function getRecordsPolicy() {
	const adminOpenids = Array.from(
		new Set([
			...parseOpenidList(RECORDS_POLICY.adminOpenids),
			...parseOpenidList(process.env.ADMIN_OPENIDS)
		])
	)
	const scopeMode = normalizeScopeMode(process.env.RECORDS_SCOPE_MODE || RECORDS_POLICY.scopeMode)
	const showSourceTag = normalizeShowSourceTag(
		process.env.RECORDS_SHOW_SOURCE_TAG || RECORDS_POLICY.showSourceTag
	)
	const showMineTag = parseBool(process.env.RECORDS_SHOW_MINE_TAG, RECORDS_POLICY.showMineTag)
	const rawMineText = process.env.RECORDS_MINE_TAG_TEXT || RECORDS_POLICY.mineTagText
	const mineTagText =
		typeof rawMineText === 'string' && rawMineText.trim()
			? rawMineText.trim().slice(0, 12)
			: '我的'

	return {
		adminOpenids,
		adminOpenidSet: new Set(adminOpenids),
		scopeMode,
		showSourceTag,
		showMineTag,
		mineTagText
	}
}

function getRecordsViewContext(reqOpenid) {
	const openid = String(reqOpenid || '').trim()
	const policy = getRecordsPolicy()
	const isAdmin = Boolean(openid && policy.adminOpenidSet.has(openid))
	const canViewAll = policy.scopeMode === 'all' || isAdmin
	const showSourceTag =
		policy.showSourceTag === 'all' || (policy.showSourceTag === 'admin' && isAdmin)
	const showMineTag = Boolean(policy.showMineTag && isAdmin && canViewAll && policy.mineTagText)

	return {
		openid,
		isAdmin,
		canViewAll,
		showSourceTag,
		showMineTag,
		mineTagText: policy.mineTagText
	}
}

function formatRecordForViewer(row, viewCtx, { platformMeta, clientSource, clientSourceName }) {
	const isMine = Boolean(viewCtx.openid && row.openid === viewCtx.openid)
	return {
		id: row.id,
		platform: row.platform,
		media_type: row.media_type,
		url: row.url,
		title: row.title,
		author_name: row.author_name || '',
		author_id: row.author_id || '',
		is_downloaded: Boolean(Number(row.is_downloaded) === 1),
		downloaded_at: row.downloaded_at || null,
		created_at: row.created_at,
		platform_name: platformMeta.name,
		platform_icon: platformMeta.icon,
		client_source: viewCtx.showSourceTag ? clientSource : '',
		client_source_name: viewCtx.showSourceTag ? clientSourceName : '',
		is_mine: viewCtx.showMineTag ? isMine : false,
		mine_tag: viewCtx.showMineTag && isMine ? viewCtx.mineTagText : ''
	}
}

module.exports = {
	RECORDS_POLICY,
	getRecordsPolicy,
	getRecordsViewContext,
	formatRecordForViewer
}
