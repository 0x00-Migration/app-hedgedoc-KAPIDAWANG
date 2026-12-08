// SQLite 适配层 + 迁移运行器。
// Dopame 后端跑 Bun（bun:sqlite）；本地 Node >= 22.3 回退 node:sqlite。
// 不使用 npm sqlite3 —— acdev 1.2.3 拒绝 V8 原生插件，见 backend.md。
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'

let Sqlite: any
try {
  Sqlite = (await import('bun:sqlite')).Database
} catch {
  Sqlite = (await import('node:sqlite')).DatabaseSync
}

// backend.files 条目按项目相对路径复制：backend/migrations → <bundle>/backend/migrations。
// 开发时 import.meta.dir = 项目根，打包后 = .acde/backend，两者都需再拼一层 backend。
const ROOT = join(import.meta.dir, 'backend')
// 多窗口（package.json multiple:true）时每个窗口后端跑在各自的 bwrap 里，
// ACDE_APP_DATA 与 apps/hedgedoc 都是各自 tmpfs 隔离的，各写一份 DB 会导致
// 账号/笔记/同步全部互相不可见。acdev 把 storage/app-hedgedoc 从 acfs 显式
// bind 到每个窗口，是唯一跨窗口共享且持久的目录，必须首选它。
// 若该文件系统拒绝 SQLite 建库（如部分 Windows 过滤驱动），再逐个回退到
// 应用数据目录与系统临时目录，保证后端始终可用。
function initDb() {
  const candidates = [
    join(homedir(), '.local', 'share', 'acde', 'storage', 'app-hedgedoc'),
    process.env.ACDE_APP_DATA,
    join(homedir(), '.local', 'share', 'acde', 'apps', 'hedgedoc'),
    join(tmpdir(), 'hedgedoc-data'),
  ].filter(Boolean) as string[]
  let lastError: any
  for (const dir of candidates) {
    try {
      mkdirSync(dir, { recursive: true })
      const database = new Sqlite(join(dir, 'hedgedoc.sqlite'))
      database.exec('PRAGMA journal_mode = WAL')
      return { database, dir }
    } catch (e) {
      lastError = e
    }
  }
  throw lastError
}
const { database, dir: DATA } = initDb()
const UPLOADS = join(DATA, 'uploads')
mkdirSync(UPLOADS, { recursive: true })

export const db = database
db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)')

const stmtCache = new Map<string, any>()
function stmt(sql: string) {
  let s = stmtCache.get(sql)
  if (!s) {
    s = typeof db.query === 'function' ? db.query(sql) : db.prepare(sql)
    stmtCache.set(sql, s)
  }
  return s
}

// 运行时读取随包携带的迁移目录（绝不依赖 process.cwd()）
const migrationsDir = join(ROOT, 'migrations')
for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
  if (stmt('SELECT 1 FROM schema_migrations WHERE name=?').get(f)) continue
  db.exec(readFileSync(join(migrationsDir, f), 'utf8'))
  stmt('INSERT INTO schema_migrations VALUES (?, ?)').run(f, Date.now())
}

export const all = (sql: string, ...p: any[]) => stmt(sql).all(...p)
export const get = (sql: string, ...p: any[]) => stmt(sql).get(...p) as any
export const run = (sql: string, ...p: any[]) => stmt(sql).run(...p)
export { DATA, UPLOADS, ROOT }
