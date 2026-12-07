// HedgeDoc 后端：运行时数据放内存，多窗口同步靠 revision 版本号。
// 持久化由前端 localStorage 快照 + 本服务的 /api/restore 完成（关闭应用重开不丢）。
// 若运行环境允许后端写磁盘，会额外落盘作为兜底；失败则静默忽略。
const DATA_DIR = process.env.HEDGEDOC_DATA_DIR || (import.meta.dir + '/data')

interface Note {
  id: string
  title: string
  content: string
  owner: string
  updatedAt: number
  revision: number
}
interface User { username: string; salt: string; passwordHash: string }
interface Session { token: string; username: string; expires: number }
interface Upload { data: Uint8Array; type: string }

const notes = new Map<string, Note>()
const users = new Map<string, User>()
const sessions = new Map<string, Session>()
const uploads = new Map<string, Upload>()

function bytesToB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function ensureLoaded() {
  try {
    const raw = Bun.file(DATA_DIR + '/notes.json')
    if (raw.size > 0) for (const n of JSON.parse(await raw.json())) notes.set(n.id, n)
  } catch {}
  try {
    const raw = Bun.file(DATA_DIR + '/users.json')
    if (raw.size > 0) for (const u of JSON.parse(await raw.json())) users.set(u.username, u)
  } catch {}
  try {
    const raw = Bun.file(DATA_DIR + '/extra.json')
    if (raw.size > 0) {
      const d = JSON.parse(await raw.json())
      for (const s of d.sessions || []) if (s.expires > Date.now()) sessions.set(s.token, s)
      for (const u of d.uploads || []) {
        if (typeof u.data === 'string') uploads.set(u.name, { data: b64ToBytes(u.data), type: u.type })
      }
    }
  } catch {}
}
ensureLoaded()

function persist() {
  try {
    require('node:fs').mkdirSync(DATA_DIR, { recursive: true })
    Bun.write(DATA_DIR + '/notes.json', JSON.stringify([...notes.values()]))
    Bun.write(DATA_DIR + '/users.json', JSON.stringify([...users.values()]))
    Bun.write(DATA_DIR + '/extra.json', JSON.stringify({
      sessions: [...sessions.values()],
      uploads: [...uploads.entries()].map(([name, u]) => ({ name, type: u.type, data: bytesToB64(u.data) })),
    }))
  } catch {}
}

function hashPassword(password: string, salt: string) {
  return require('node:crypto').createHash('sha256').update(salt + ':' + password).digest('hex')
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Access-Control-Allow-Origin': '*' } })
}

function currentUser(req: Request): string | null {
  const token = new URL(req.url, 'http://x').searchParams.get('token') || req.headers.get('x-auth-token')
  if (!token) return null
  const s = sessions.get(token)
  if (!s || s.expires < Date.now()) return null
  return s.username
}

function newId() {
  return Math.random().toString(36).slice(2, 10)
}

function bytesToB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s)
}
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url, 'http://x')
    const path = url.pathname
    const method = request.method

    // 前端持久化：导出完整运行时快照（含图片与会话），由前端存入 localStorage
    if (path === '/api/snapshot' && method === 'GET') {
      return json({
        notes: [...notes.values()],
        users: [...users.values()],
        sessions: [...sessions.values()],
        uploads: [...uploads.entries()].map(([name, u]) => ({ name, type: u.type, data: bytesToB64(u.data) })),
      })
    }

    // 前端持久化：应用启动时把 localStorage 里的快照灌回内存（仅当内存为空，避免覆盖其他窗口的在线数据）
    if (path === '/api/restore' && method === 'POST') {
      try {
        const body = await request.json()
        let restored = false
        if (notes.size === 0 && users.size === 0) {
          restored = true
          for (const n of body.notes || []) notes.set(n.id, n as Note)
          for (const u of body.users || []) users.set(u.username, u as User)
          for (const s of body.sessions || []) {
            if (s.expires > Date.now()) sessions.set(s.token, s as Session)
          }
          for (const u of body.uploads || []) {
            if (typeof u.data === 'string') uploads.set(u.name, { data: b64ToBytes(u.data), type: u.type })
          }
        }
        return json({ ok: true, restored })
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    }

    // 图片上传，文件存内存（随快照持久化到前端）
    if (path === '/api/upload' && method === 'POST') {
      try {
        const form = await request.formData()
        const file = form.get('file')
        if (!(file instanceof File)) return json({ error: 'no file' }, 400)
        const ext = (file.name.match(/\.[^.]+$/) || ['.png'])[0].toLowerCase()
        const name = newId() + ext
        uploads.set(name, { data: new Uint8Array(await file.arrayBuffer()), type: file.type || MIME[ext] || 'application/octet-stream' })
        return json({ url: '/uploads/' + name, name: file.name })
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    }

    if (path.startsWith('/uploads/')) {
      const name = path.slice('/uploads/'.length)
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return json({ error: 'bad name' }, 400)
      const img = uploads.get(name)
      if (img) {
        return new Response(img.data, { headers: { 'Content-Type': img.type, 'Cache-Control': 'public, max-age=86400' } })
      }
      return json({ error: 'not found' }, 404)
    }

    if (path === '/api/register' && method === 'POST') {
      const body = await request.json()
      const username = body.username
      const password = body.password
      if (!username || !password) return json({ error: '参数错误' }, 400)
      if (users.has(username)) return json({ error: '用户名已存在' }, 409)
      const salt = Math.random().toString(36).slice(2)
      users.set(username, { username, salt, passwordHash: hashPassword(password, salt) })
      persist()
      return json({ ok: true })
    }

    if (path === '/api/login' && method === 'POST') {
      const body = await request.json()
      const u = users.get(body.username)
      if (!u || u.passwordHash !== hashPassword(body.password, u.salt)) return json({ error: '用户名或密码错误' }, 401)
      const token = newId() + newId()
      sessions.set(token, { token, username: u.username, expires: Date.now() + 30 * 24 * 3600 * 1000 })
      return json({ token, username: u.username })
    }

    if (path === '/api/me') {
      const username = currentUser(request)
      return username ? json({ username }) : json({ username: null }, 401)
    }

    if (path === '/api/notes') {
      const username = currentUser(request)
      if (method === 'GET') {
        const list = [...notes.values()]
          .filter((n) => n.owner === username || n.owner === 'anonymous')
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map(({ id, title, updatedAt, owner }) => ({ id, title, updatedAt, owner }))
        return json({ notes: list })
      }
      if (method === 'POST') {
        const body = await request.json()
        const id = newId()
        const now = Date.now()
        const note: Note = {
          id, title: body.title || '未命名笔记', content: body.content || '',
          owner: username || 'anonymous', updatedAt: now, revision: 0,
        }
        notes.set(id, note)
        persist()
        return json(note)
      }
    }

    const noteMatch = path.match(/^\/api\/notes\/([A-Za-z0-9_-]+)$/)
    if (noteMatch) {
      const note = notes.get(noteMatch[1])
      if (!note) return json({ error: 'not found' }, 404)
      if (method === 'GET') return json(note)
      if (method === 'PUT') {
        const body = await request.json()
        if (typeof body.revision === 'number' && body.revision < note.revision) {
          return json({ error: 'conflict', note }, 409)
        }
        note.title = body.title ?? note.title
        note.content = body.content ?? note.content
        note.revision = note.revision + 1
        note.updatedAt = Date.now()
        persist()
        return json(note)
      }
      if (method === 'DELETE') {
        notes.delete(note.id)
        persist()
        return json({ ok: true })
      }
    }

    return json({ error: 'not found', path }, 404)
  },
}
