// HedgeDoc 后端：笔记存本地，注册登录，上传图片，多窗口同步靠 revision 版本号
// acdev 后端进程的 cwd 不可写，必须用绝对路径；import.meta.dir 指向可写的运行时 backend 目录
const DATA_DIR = process.env.HEDGEDOC_DATA_DIR || (import.meta.dir + '/data')

interface Note {
  id: string
  title: string
  content: string
  owner: string
  updatedAt: number
  revision: number
}

const notes = new Map<string, Note>()
const users = new Map<string, { username: string; salt: string; passwordHash: string }>()
const sessions = new Map<string, { token: string; username: string; expires: number }>()
// acdev 沙箱禁止后端进程写磁盘，图片存内存（应用运行期间有效）
const uploads = new Map<string, { data: Uint8Array; type: string }>()

async function ensureLoaded() {
  try {
    const raw = Bun.file(DATA_DIR + '/notes.json')
    if (raw.size > 0) for (const n of JSON.parse(await raw.json())) notes.set(n.id, n)
  } catch {}
  try {
    const raw = Bun.file(DATA_DIR + '/users.json')
    if (raw.size > 0) for (const u of JSON.parse(await raw.json())) users.set(u.username, u)
  } catch {}
}
ensureLoaded()

function persist() {
  try {
    require('node:fs').mkdirSync(DATA_DIR, { recursive: true })
    Bun.write(DATA_DIR + '/notes.json', JSON.stringify([...notes.values()]))
    Bun.write(DATA_DIR + '/users.json', JSON.stringify([...users.values()]))
  } catch (e) {
    console.error('persist failed', e)
  }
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

    // 图片上传，文件存本地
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