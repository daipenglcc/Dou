const { Pool } = require('pg')

let pool = null
let initPromise = null
let tablesReady = false

function createPool() {
	const connectionString = process.env.POSTGRES_URL
	if (!connectionString) {
		console.warn('[DB Init Warning] POSTGRES_URL not set, database disabled')
		return null
	}

	const instance = new Pool({
		connectionString,
		max: 5,
		idleTimeoutMillis: 30000,
		connectionTimeoutMillis: 15000,
		ssl: connectionString.includes('sslmode=require') ? { rejectUnauthorized: false } : false
	})

	// 防止 Neon 自动休眠断开空闲连接时触发未捕获的 Pool error 事件
	instance.on('error', (err) => {
		console.error('[DB Pool Error]', err.message)
	})

	return instance
}

async function ensureTables(activePool) {
	if (tablesReady) return

	await activePool.query(`
		CREATE TABLE IF NOT EXISTS parse_records (
			id SERIAL PRIMARY KEY,
			openid VARCHAR(100) NOT NULL,
			platform VARCHAR(50) DEFAULT NULL,
			media_type VARCHAR(20) DEFAULT NULL,
			url TEXT,
			title TEXT,
			created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		)
	`)

	// 降级为代理的媒体域名记录表（用于 24h 冷却去重与每日自检汇总）
	await activePool.query(`
		CREATE TABLE IF NOT EXISTS proxy_fallback_domains (
			id SERIAL PRIMARY KEY,
			host VARCHAR(255) NOT NULL UNIQUE,
			platform VARCHAR(50) DEFAULT 'unknown',
			media_type VARCHAR(20) DEFAULT 'unknown',
			source VARCHAR(30) DEFAULT 'web',
			reason TEXT,
			sample_url TEXT,
			hit_count INTEGER DEFAULT 1,
			last_notified_at TIMESTAMP DEFAULT NULL,
			created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		)
	`)

	tablesReady = true
}

async function initDB() {
	if (pool && tablesReady) return pool
	if (initPromise) return initPromise

	initPromise = (async () => {
		try {
			if (!pool) {
				pool = createPool()
			}
			if (!pool) return null

			await ensureTables(pool)
			console.log('PostgreSQL database initialized (Neon)')
			return pool
		} catch (error) {
			console.error('Failed to initialize PostgreSQL database:', error.message)
			// 初始化失败后释放 Promise，允许后续请求自动重试自愈
			initPromise = null
			throw error
		}
	})()

	return initPromise
}

/**
 * 幂等获取已就绪的连接池（冷启动或首次初始化波动时自动等待/重试）
 */
async function ensureDB() {
	if (pool && tablesReady) return pool
	try {
		return await initDB()
	} catch {
		return pool
	}
}

function getPool() {
	if (!pool) {
		pool = createPool()
	}
	return pool
}

module.exports = {
	initDB,
	ensureDB,
	getPool
}
