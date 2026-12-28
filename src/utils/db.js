const fs = require('fs')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')

const DEFAULT_DB_PATH = path.join(__dirname, '../../data/dou.sqlite')

const SCHEMA_SQL = `
	CREATE TABLE IF NOT EXISTS parse_records (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		openid TEXT NOT NULL,
		platform TEXT DEFAULT NULL,
		media_type TEXT DEFAULT NULL,
		client_source TEXT DEFAULT NULL,
		url TEXT,
		title TEXT,
		author_name TEXT DEFAULT NULL,
		author_id TEXT DEFAULT NULL,
		is_downloaded INTEGER DEFAULT 0,
		downloaded_at TEXT DEFAULT NULL,
		created_at TEXT DEFAULT (datetime('now', '+8 hours'))
	);
	CREATE INDEX IF NOT EXISTS idx_parse_records_created_id
		ON parse_records (created_at DESC, id DESC);
	CREATE INDEX IF NOT EXISTS idx_parse_records_openid_created_id
		ON parse_records (openid, created_at DESC, id DESC);
	CREATE TABLE IF NOT EXISTS proxy_fallback_domains (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		host TEXT NOT NULL UNIQUE,
		platform TEXT DEFAULT 'unknown',
		media_type TEXT DEFAULT 'unknown',
		source TEXT DEFAULT 'web',
		reason TEXT,
		sample_url TEXT,
		hit_count INTEGER DEFAULT 1,
		last_notified_at TEXT DEFAULT NULL,
		created_at TEXT DEFAULT (datetime('now', '+8 hours')),
		updated_at TEXT DEFAULT (datetime('now', '+8 hours'))
	);
	CREATE TABLE IF NOT EXISTS domain_hit_stats (
		host TEXT PRIMARY KEY,
		platform TEXT DEFAULT 'unknown',
		media_type TEXT DEFAULT 'unknown',
		hit_count INTEGER DEFAULT 0,
		fallback_count INTEGER DEFAULT 0,
		first_seen_at TEXT DEFAULT (datetime('now', '+8 hours')),
		last_seen_at TEXT DEFAULT (datetime('now', '+8 hours'))
	);
	CREATE INDEX IF NOT EXISTS idx_domain_hit_stats_count
		ON domain_hit_stats (hit_count DESC, last_seen_at DESC);
`

let db = null

function getDBPath() {
	return process.env.SQLITE_PATH || DEFAULT_DB_PATH
}

function ensureParseRecordsSchema(activeDB) {
	const cols = activeDB.prepare('PRAGMA table_info(parse_records)').all()
	const colNames = new Set(cols.map((col) => col.name))
	if (!colNames.has('client_source')) {
		activeDB.exec('ALTER TABLE parse_records ADD COLUMN client_source TEXT DEFAULT NULL;')
	}
	if (!colNames.has('author_name')) {
		activeDB.exec('ALTER TABLE parse_records ADD COLUMN author_name TEXT DEFAULT NULL;')
	}
	if (!colNames.has('author_id')) {
		activeDB.exec('ALTER TABLE parse_records ADD COLUMN author_id TEXT DEFAULT NULL;')
	}
	if (!colNames.has('is_downloaded')) {
		activeDB.exec('ALTER TABLE parse_records ADD COLUMN is_downloaded INTEGER DEFAULT 0;')
	}
	if (!colNames.has('downloaded_at')) {
		activeDB.exec('ALTER TABLE parse_records ADD COLUMN downloaded_at TEXT DEFAULT NULL;')
	}
	activeDB.exec(`
		UPDATE parse_records
		SET client_source = CASE WHEN openid LIKE 'web_%' THEN 'web' ELSE 'mp' END
		WHERE client_source IS NULL OR client_source = '';
	`)
}

function getDB() {
	if (db) return db
	const dbPath = getDBPath()
	fs.mkdirSync(path.dirname(dbPath), { recursive: true })
	db = new DatabaseSync(dbPath)
	db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;')
	db.exec(SCHEMA_SQL)
	ensureParseRecordsSchema(db)
	return db
}

async function initDB() {
	const activeDB = getDB()
	console.log(`SQLite database initialized: ${getDBPath()}`)
	return activeDB
}

async function query(sql, params = []) {
	const activeDB = getDB()
	const stmt = activeDB.prepare(sql)
	const trimmed = sql.trimStart().toUpperCase()
	if (
		trimmed.startsWith('SELECT') ||
		trimmed.startsWith('PRAGMA') ||
		trimmed.startsWith('WITH')
	) {
		const rows = stmt.all(...params).map((row) => ({ ...row }))
		return { rows }
	}
	const info = stmt.run(...params)
	return {
		rows: [],
		changes: info.changes,
		lastInsertRowid: info.lastInsertRowid
	}
}

function closeDB() {
	if (!db) return
	try {
		db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
		db.close()
	} catch (err) {
		console.error('[DB Close Error]', err.message)
	} finally {
		db = null
	}
}

module.exports = { initDB, getDB, query, closeDB, getDBPath }
