// HedgeDoc 后端：SQLite 落盘存储（bun:sqlite / node:sqlite）+ 服务端模板渲染。
// 所有运行时数据（用户、会话、笔记、上传）都在 SQLite / 应用数据目录，不再依赖前端 localStorage 快照。
import { createHash } from 'node:crypto'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { all, get, run, DATA, UPLOADS, ROOT } from './backend/db.ts'
import { render } from './src/markdown.js'

interface Note {
  id: string
  title: string
  content: string
  owner: string
  updated_at: number
  revision: number
}

function hashPassword(password: string, salt: string) {
  return createHash('sha256').update(salt + ':' + password).digest('hex')
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Access-Control-Allow-Origin': '*' } })
}

function currentUser(req: Request): string | null {
  const token = new URL(req.url, 'http://x').searchParams.get('token') || req.headers.get('x-auth-token')
  if (!token) return null
  const s = get('SELECT username, expires FROM sessions WHERE token=?', token)
  if (!s || s.expires < Date.now()) return null
  return s.username
}

function requireUser(req: Request): string | null {
  return currentUser(req)
}

function newId() {
  return Math.random().toString(36).slice(2, 10)
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

function template(name: string) {
  return readFileSync(join(ROOT, 'templates', name), 'utf8')
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url, 'http://x')
    const path = url.pathname
    const method = request.method

    // 图片上传：字节写入应用数据目录，元数据进 SQLite
    if (path === '/api/upload' && method === 'POST') {
      try {
        const form = await request.formData()
        const file = form.get('file')
        if (!(file instanceof File)) return json({ error: 'no file' }, 400)
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (bytes.length > 8 * 1024 * 1024) return json({ error: '文件超过 8MB 限制' }, 413)
        const ext = (file.name.match(/\.[A-Za-z0-9]+$/) || ['.png'])[0].toLowerCase()
        if (!MIME[ext]) return json({ error: '不支持的文件类型' }, 400)
        const name = newId() + ext
        writeFileSync(join(UPLOADS, name), bytes)
        run('INSERT INTO uploads VALUES (?, ?, ?, ?, ?)', name, file.name, file.type || MIME[ext], bytes.length, Date.now())
        return json({ url: '/uploads/' + name, name: file.name })
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    }

    if (path.startsWith('/uploads/')) {
      const name = path.slice('/uploads/'.length)
      if (!/^[A-Za-z0-9._-]+$/.test(name)) return json({ error: 'bad name' }, 400)
      const meta = get('SELECT mime FROM uploads WHERE name=?', name)
      const file = join(UPLOADS, name)
      if (meta && existsSync(file)) {
        return new Response(readFileSync(file), {
          headers: { 'Content-Type': meta.mime, 'Cache-Control': 'public, max-age=86400' },
        })
      }
      return json({ error: 'not found' }, 404)
    }

    if (path === '/api/register' && method === 'POST') {
      try {
        const body = await request.json()
        const username = String(body.username || '')
        const password = String(body.password || '')
        if (!username || !password) return json({ error: '参数错误' }, 400)
        if (get('SELECT 1 FROM users WHERE username=?', username)) return json({ error: '用户名已存在' }, 409)
        const salt = Math.random().toString(36).slice(2)
        run('INSERT INTO users VALUES (?, ?, ?, ?)', username, salt, hashPassword(password, salt), Date.now())
        return json({ ok: true })
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    }

    if (path === '/api/login' && method === 'POST') {
      try {
        const body = await request.json()
        const u = get('SELECT salt, password_hash FROM users WHERE username=?', String(body.username || ''))
        if (!u || u.password_hash !== hashPassword(String(body.password || ''), u.salt)) {
          return json({ error: '用户名或密码错误' }, 401)
        }
        const token = newId() + newId()
        run('INSERT INTO sessions VALUES (?, ?, ?)', token, body.username, Date.now() + 30 * 24 * 3600 * 1000)
        return json({ token, username: body.username })
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    }

    if (path === '/api/me') {
      const username = currentUser(request)
      return username ? json({ username }) : json({ username: null }, 401)
    }

    // 新功能：笔记全文搜索（标题 + 正文），按更新时间倒序返回命中的摘要信息
    if (path === '/api/search' && method === 'GET') {
      const username = requireUser(request)
      const q = url.searchParams.get('q') || ''
      if (!q.trim()) return json({ notes: [] })
      const like = '%' + q.replace(/[%"_]/g, (c) => '\\' + c) + '%'
      const hits = all(
        `SELECT id, title, updated_at, owner,
                CASE WHEN instr(lower(title), lower(?)) > 0 THEN 1 ELSE 0 END AS in_title,
                substr(content, MAX(1, instr(lower(content), lower(?)) - 30), 80) AS snippet
           FROM notes
          WHERE (owner=? OR owner='anonymous')
            AND (lower(title) LIKE ? ESCAPE '\\' OR lower(content) LIKE ? ESCAPE '\\')
          ORDER BY updated_at DESC`,
        q, q, username || '', like, like,
      )
      return json({ notes: hits })
    }

    if (path === '/api/notes') {
      const username = requireUser(request)
      if (method === 'GET') {
        const list = all(
          'SELECT id, title, updated_at, owner FROM notes WHERE owner=? OR owner=? ORDER BY updated_at DESC',
          username || '', 'anonymous',
        )
        return json({ notes: list })
      }
      if (method === 'POST') {
        const body = await request.json()
        const id = newId()
        const now = Date.now()
        const title = body.title || '未命名笔记'
        const content = body.content || ''
        const owner = username || 'anonymous'
        run('INSERT INTO notes VALUES (?, ?, ?, ?, ?, 0)', id, title, content, owner, now)
        return json({ id, title, content, owner, updated_at: now, revision: 0 })
      }
    }

    const noteMatch = path.match(/^\/api\/notes\/([A-Za-z0-9_-]+)$/)
    if (noteMatch) {
      const note = get('SELECT * FROM notes WHERE id=?', noteMatch[1])
      if (!note) return json({ error: 'not found' }, 404)
      if (method === 'GET') {
        return json({
          id: note.id, title: note.title, content: note.content,
          owner: note.owner, updated_at: note.updated_at, revision: note.revision,
        })
      }
      if (method === 'PUT') {
        const body = await request.json()
        if (typeof body.revision === 'number' && body.revision < note.revision) {
          return json({ error: 'conflict', note }, 409)
        }
        const title = body.title ?? note.title
        const content = body.content ?? note.content
        const now = Date.now()
        run('UPDATE notes SET title=?, content=?, revision=revision+1, updated_at=? WHERE id=?', title, content, now, note.id)
        return json({
          id: note.id, title, content, owner: note.owner, updated_at: now, revision: note.revision + 1,
        })
      }
      if (method === 'DELETE') {
        run('DELETE FROM notes WHERE id=?', note.id)
        return json({ ok: true })
      }
    }

    // 发布页：后端读模板 + Markdown 渲染，返回完整只读 HTML
    const publishMatch = path.match(/^\/api\/publish\/([A-Za-z0-9_-]+)$/)
    if (publishMatch && method === 'GET') {
      const note = get('SELECT title, content FROM notes WHERE id=?', publishMatch[1])
      if (!note) return json({ error: 'not found' }, 404)
      const html = template('publish.html')
        .replaceAll('{{TITLE}}', note.title.replace(/[&<>"]/g, (c: string) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!)))
        .replace('{{BODY}}', render(note.content))
      return json({ html })
    }

    // 幻灯片：后端按空行分页，套 slides.html 模板
    const slidesMatch = path.match(/^\/api\/slides\/([A-Za-z0-9_-]+)$/)
    if (slidesMatch && method === 'GET') {
      const note = get('SELECT title, content FROM notes WHERE id=?', slidesMatch[1])
      if (!note) return json({ error: 'not found' }, 404)
      const slides = (note.content || '# 空笔记\n暂无内容')
        .split(/\n\s*\n/).filter(Boolean)
        .map((s: string) => '<section class="slide">' + render(s) + '</section>')
        .join('\n')
      const html = template('slides.html').replace('{{SLIDES}}', slides)
      return json({ html })
    }

    return json({ error: 'not found', path }, 404)
  },
}
