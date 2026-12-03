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

const SCHEMA_SQL = `
	CREATE TABLE IF NOT EXISTS parse_records (
		id SERIAL PRIMARY KEY,
		openid VARCHAR(100) NOT NULL,
		platform VARCHAR(50) DEFAULT NULL,
		media_type VARCHAR(20) DEFAULT NULL,
		url TEXT,
		title TEXT,
		created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
	);
	CREATE INDEX IF NOT EXISTS idx_parse_records_created_id
		ON parse_records (created_at DESC, id DESC);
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
	);
`

async function ensureTables(activePool) {
	if (tablesReady) return

	// 合并为单次 SQL 往返，减少 Serverless 与远端 Neon 之间的 DDL 延迟
	await activePool.query(SCHEMA_SQL)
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
 * 幂等获取连接池：
 * - Vercel Serverless 下直接返回连接池，免去每次冷启动的 DDL 往返开销（表结构缺失时由 query() 捕获 42P01 自动补建）
 * - 本地/常驻服务环境确保表结构与索引已初始化
 */
async function ensureDB() {
	if (process.env.VERCEL) return getPool()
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

/**
 * 执行 SQL 查询（跳过冷启动 DDL 往返；若遇 PostgreSQL 42P01 表不存在错误则自动建表并重试一次）
 */
async function query(sql, params) {
	const activePool = getPool()
	if (!activePool) return null

	try {
		return await activePool.query(sql, params)
	} catch (error) {
		if (error && error.code === '42P01' && !tablesReady) {
			await initDB()
			return activePool.query(sql, params)
		}
		throw error
	}
}

module.exports = {
	initDB,
	ensureDB,
	getPool,
	query
}
