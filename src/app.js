import { render } from './markdown.js'
import { actions } from 'acde:actions'
import { open } from 'acde:open'
import win from 'acde:window'

const $ = (id) => document.getElementById(id)

// ---- 鼠标选择文本兼容修复（Dopame 浏览器）----
// 实测该浏览器点击普通文本框只会聚焦，光标不随鼠标移动、也无法拖选文字（键盘方向键与 Ctrl+A 正常）。
// 用 canvas 按实际字体测量文字宽度，把鼠标横坐标换算成字符下标，
// 手动实现：单击定位光标 / 拖动选择 / 双击选词 / 三击全选。
function enableClickCaret(el) {
  if (!el || el._clickCaretFixed) return
  el._clickCaretFixed = true
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  let dragging = false
  let anchor = 0

  function idxFromClientX(clientX) {
    try {
      const cs = getComputedStyle(el)
      ctx.font = cs.font || ((parseFloat(cs.fontSize) || 16) + 'px ' + (cs.fontFamily || 'sans-serif'))
      const padL = parseFloat(cs.paddingLeft) || 0
      const borderL = parseFloat(cs.borderLeftWidth) || 0
      const x = clientX - el.getBoundingClientRect().left - padL - borderL + el.scrollLeft
      const v = el.value
      const chars = Array.from(v)
      let idx = v.length
      let w = 0
      for (let i = 0; i < chars.length; i++) {
        w += ctx.measureText(chars[i]).width
        if (w > x) { idx = chars.slice(0, i).join('').length; break }
      }
      return idx
    } catch { return el.value.length }
  }
  function applySel(a, b) {
    try { el.setSelectionRange(Math.min(a, b), Math.max(a, b)) } catch { }
  }
  function isText() {
    return ['text', 'search', 'url', 'tel', 'password'].includes(String(el.type || 'text').toLowerCase())
  }

  el.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0 || !isText()) return
    anchor = idxFromClientX(ev.clientX)
    dragging = true
    el.focus()
    applySel(anchor, anchor)
  }, true)

  window.addEventListener('mousemove', (ev) => {
    if (!dragging) return
    applySel(anchor, idxFromClientX(ev.clientX))
  }, true)
  window.addEventListener('mouseup', () => { dragging = false }, true)

  el.addEventListener('dblclick', (ev) => {
    if (!isText()) return
    const idx = idxFromClientX(ev.clientX)
    const v = el.value
    let s = idx, e = idx
    while (s > 0 && /[A-Za-z0-9_]/.test(v[s - 1])) s--
    while (e < v.length && /[A-Za-z0-9_]/.test(v[e])) e++
    if (s === e) { s = 0; e = v.length }
    applySel(s, e)
  }, true)

  el.addEventListener('click', (ev) => {
    if (isText() && ev.detail >= 3) applySel(0, el.value.length)
  }, true)
}

// 侧栏搜索框、工具栏标题框、登录输入框都补上鼠标光标修复
enableClickCaret($('searchInput'))
enableClickCaret($('titleInput'))
enableClickCaret($('loginUser'))
enableClickCaret($('loginPass'))

const TOKEN_KEY = 'hedgedoc_token'
let token = localStorage.getItem(TOKEN_KEY) || ''
// agent 动作可能在模块变量初始化后才触发，调用时从 localStorage 重新取，避免误判未登录
function ensureToken() {
  const stored = localStorage.getItem(TOKEN_KEY) || ''
  if (stored && stored !== token) token = stored
  return token
}
let notes = []
let searchResults = null // 新功能：全文搜索命中结果（null 表示展示全部笔记）
let current = null
let revision = 0
let pollTimer = null
let slides = []
let slideIndex = 0

function api(path, options = {}) {
  ensureToken()
  const sep = path.includes('?') ? '&' : '?'
  const url = path + (token ? sep + 'token=' + encodeURIComponent(token) : '')
  return fetch(url, options).then(async (r) => {
    const data = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status))
    return data
  })
}

// 数据存储完全由后端 SQLite 负责；localStorage 只保留登录 token（对应 sessions 表）。

function showLogin(show) { $('login').classList.toggle('show', show) }

async function refreshUser() {
  if (!token) return
  try {
    const me = await api('/api/me')
    $('userLabel').textContent = '👤 ' + me.username
    $('authBtn').style.display = 'none'
    $('logoutBtn').style.display = ''
  } catch {
    token = ''
    localStorage.removeItem(TOKEN_KEY)
    clearWorkspace()
  }
}

// 退出登录：停止同步，清空所有运行时状态与页面内容，回到未登录界面
function clearWorkspace() {
  clearInterval(pollTimer)
  pollTimer = null
  notes = []
  searchResults = null
  if ($('searchInput')) $('searchInput').value = ''
  current = null
  revision = 0
  slides = []
  slideIndex = 0
  $('noteList').innerHTML = ''
  $('titleInput').value = ''
  $('editor').value = ''
  $('preview').innerHTML = ''
  $('status').textContent = '就绪'
  $('slides').classList.remove('show')
  $('publish').classList.remove('show')
  $('main').classList.remove('show')
}

async function loadNotes() {
  try {
    const data = await api('/api/notes')
    notes = data.notes
    renderNoteList()
  } catch (e) {
    $('status').textContent = '加载失败：' + e.message
  }
}

function renderNoteList() {
  $('noteList').innerHTML = ''
  const list = searchResults !== null ? searchResults : notes
  for (const n of list) {
    const div = document.createElement('button')
    div.className = 'note-item' + (current && current.id === n.id ? ' active' : '')
    div.type = 'button'
    let label = (n.title || '未命名') + '  ' + new Date(n.updated_at).toLocaleString()
    if (searchResults !== null && n.snippet) label += '\n搜索命中：…' + n.snippet + '…'
    div.textContent = label
    div.setAttribute('aria-label', '打开笔记：' + (n.title || '未命名'))
    div.onclick = () => openNote(n.id)
    $('noteList').appendChild(div)
  }
  if (searchResults !== null && !searchResults.length) {
    $('noteList').textContent = '没有匹配的笔记'
  }
}

// 新功能：全文搜索（标题 + 正文），输入即过滤左侧笔记列表
let searchTimer = null
$('searchInput').addEventListener('input', () => {
  clearTimeout(searchTimer)
  const q = $('searchInput').value.trim()
  if (!q) { searchResults = null; renderNoteList(); return }
  searchTimer = setTimeout(async () => {
    try {
      const data = await api('/api/search?q=' + encodeURIComponent(q))
      searchResults = data.notes
      renderNoteList()
    } catch (e) {
      $('status').textContent = '搜索失败：' + e.message
    }
  }, 300)
})

async function openNote(id) {
  try {
    const note = await api('/api/notes/' + id)
    current = note
    revision = note.revision
    $('titleInput').value = note.title
    $('editor').value = note.content
    $('main').classList.add('show')
    renderPreview()
    startPolling()
    renderNoteList()
  } catch (e) {
    $('status').textContent = '打开失败：' + e.message
  }
}

function renderPreview() {
  $('preview').innerHTML = render($('editor').value)
}

let saveTimer = null
function scheduleSave() {
  $('status').textContent = '编辑中…'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 600)
}

async function saveNow() {
  if (!current) return
  try {
    const data = await api('/api/notes/' + current.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: $('titleInput').value, content: $('editor').value, revision }),
    })
    revision = data.revision
    current.title = data.title
    $('status').textContent = '已保存 · ' + new Date().toLocaleTimeString()
    renderNoteList()
  } catch (e) {
    if (e.message === 'conflict') {
      const note = await api('/api/notes/' + current.id)
      $('editor').value = note.content
      $('titleInput').value = note.title
      revision = note.revision
      renderPreview()
      $('status').textContent = '已同步其他窗口的修改'
    } else {
      $('status').textContent = '保存失败：' + e.message
    }
  }
}

// 轮询实现「两个窗口编辑同一笔记实时同步」
function startPolling() {
  clearInterval(pollTimer)
  pollTimer = setInterval(async () => {
    if (!current || document.activeElement === $('editor')) return
    try {
      const note = await api('/api/notes/' + current.id)
      if (note.revision > revision) {
        $('editor').value = note.content
        $('titleInput').value = note.title
        revision = note.revision
        renderPreview()
        $('status').textContent = '已同步其他窗口的修改'
      }
    } catch {}
  }, 1500)
}

$('newNoteBtn').onclick = async () => {
  try {
    const note = await api('/api/notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '未命名笔记', content: '# 新笔记\n\n开始写吧！' }),
    })
    await loadNotes()
    openNote(note.id)
  } catch (e) {
    $('status').textContent = '新建失败：' + e.message
  }
}

$('editor').addEventListener('input', () => { renderPreview(); scheduleSave() })
$('titleInput').addEventListener('input', scheduleSave)

$('authBtn').onclick = () => showLogin(true)
$('doRegister').onclick = async () => {
  try {
    const username = $('loginUser').value
    const password = $('loginPass').value
    $('loginMsg').textContent = ''
    await api('/api/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    // 注册成功后直接用同一账号登录，自动进入笔记界面
    const data = await api('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    token = data.token
    localStorage.setItem(TOKEN_KEY, token)
    showLogin(false)
    refreshUser()
    $('main').classList.add('show')
    // 自动创建第一篇笔记，注册后立即进入编辑器
    const note = await api('/api/notes', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '我的第一篇笔记', content: '# 欢迎使用 HedgeDoc\n\n开始写吧！' }),
    })
    await loadNotes()
    openNote(note.id)
  } catch (e) { $('loginMsg').textContent = e.message }
}
$('doLogin').onclick = async () => {
  try {
    const data = await api('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: $('loginUser').value, password: $('loginPass').value }),
    })
    token = data.token
    localStorage.setItem(TOKEN_KEY, token)
    showLogin(false)
    refreshUser()
    $('main').classList.add('show')
    await loadNotes()
    // 有笔记就打开第一篇，没有就自动新建一篇
    if (notes.length) openNote(notes[0].id)
    else {
      const note = await api('/api/notes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '我的第一篇笔记', content: '# 欢迎使用 HedgeDoc\n\n开始写吧！' }),
      })
      await loadNotes()
      openNote(note.id)
    }
  } catch (e) { $('loginMsg').textContent = e.message }
}
$('logoutBtn').onclick = () => {
  token = ''
  localStorage.removeItem(TOKEN_KEY)
  $('userLabel').textContent = ''
  $('authBtn').style.display = ''
  $('logoutBtn').style.display = 'none'
  clearWorkspace()
}

// 上传图片，插入到笔记
$('uploadBtn').onclick = () => $('fileInput').click()
$('fileInput').onchange = async () => {
  const file = $('fileInput').files[0]
  if (!file) return
  const form = new FormData()
  form.append('file', file)
  try {
    const data = await api('/api/upload', { method: 'POST', body: form })
    const ta = $('editor')
    const text = '\n![' + file.name + '](' + data.url + ')\n'
    ta.value = ta.value.slice(0, ta.selectionStart) + text + ta.value.slice(ta.selectionEnd)
    renderPreview()
    scheduleSave()
    $('status').textContent = '图片已上传'
  } catch (e) { $('status').textContent = '上传失败：' + e.message }
}

// 新功能：导出当前笔记为 .md 文件下载（纯前端 Blob，不依赖后端）
$('exportBtn').onclick = () => {
  if (!current) { $('status').textContent = '请先打开一篇笔记再导出'; return }
  const title = $('titleInput').value || '未命名笔记'
  const md = '# ' + title + '\n\n' + $('editor').value + '\n'
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = title.replace(/[\\/:*?"<>|]/g, '_') + '.md'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  $('status').textContent = '已导出：' + a.download
}

// 只读发布页：由后端套模板并渲染 Markdown，前端只负责展示
$('publishBtn').onclick = async () => {
  if (!current) return
  try {
    const data = await api('/api/publish/' + current.id)
    $('publishTitle').textContent = $('titleInput').value || '未命名笔记'
    $('publishBody').innerHTML = data.html
    $('publish').classList.add('show')
  } catch (e) {
    $('status').textContent = '发布页生成失败：' + e.message
  }
}
$('publishClose').onclick = () => $('publish').classList.remove('show')

// 幻灯片模式：由后端按空行分页、套 slides.html 模板渲染后返回；前端只做翻页展示
$('slidesBtn').onclick = async () => {
  if (!current) return
  try {
    // 把 600ms 防抖里还没落盘的内容立刻保存，避免读到上一次的旧内容
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
      await saveNow()
    }
    const data = await api('/api/slides/' + current.id)
    const doc = new DOMParser().parseFromString(data.html, 'text/html')
    slides = Array.from(doc.querySelectorAll('section.slide')).map((s) => s.innerHTML)
    if (!slides.length) slides = ['<p>暂无内容</p>']
    slideIndex = 0
    showSlide()
    $('slides').classList.add('show')
  } catch (e) {
    $('status').textContent = '幻灯片生成失败：' + e.message
  }
}
function showSlide() {
  $('slideContent').innerHTML = slides[slideIndex] || ''
  $('slideNum').textContent = (slideIndex + 1) + ' / ' + slides.length
}
$('slidePrev').onclick = () => { if (slideIndex > 0) { slideIndex--; showSlide() } }
$('slideNext').onclick = () => { if (slideIndex < slides.length - 1) { slideIndex++; showSlide() } }
$('slideExit').onclick = () => $('slides').classList.remove('show')

// 修复 acdev 运行环境里 textarea 无法用鼠标定位光标 / 拖选文本的问题。
// 编辑器是等宽字体，按字符宽度把鼠标坐标换算成文本里的位置。
const caretCtx = document.createElement('canvas').getContext('2d')
function caretOffsetAt(el, clientX, clientY) {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const padL = parseFloat(cs.paddingLeft) || 0
  const padT = parseFloat(cs.paddingTop) || 0
  const lh = parseFloat(cs.lineHeight) || 22.4
  caretCtx.font = cs.fontSize + ' ' + cs.fontFamily
  const lines = el.value.split('\n')
  let lineIdx = Math.floor((clientY - r.top - padT + el.scrollTop) / lh)
  lineIdx = Math.max(0, Math.min(lineIdx, lines.length - 1))
  let offset = 0
  for (let i = 0; i < lineIdx; i++) offset += lines[i].length + 1
  const line = lines[lineIdx]
  const targetX = clientX - r.left - padL + el.scrollLeft
  let acc = 0
  let col = 0
  for (; col < line.length; col++) {
    const w = caretCtx.measureText(line[col]).width
    if (acc + w / 2 > targetX) break
    acc += w
  }
  return offset + col
}

let caretDragging = false
let caretAnchor = 0
$('editor').addEventListener('mousedown', (ev) => {
  if (ev.button !== 0) return
  const el = $('editor')
  el.focus()
  caretAnchor = caretOffsetAt(el, ev.clientX, ev.clientY)
  el.setSelectionRange(caretAnchor, caretAnchor)
  caretDragging = true
  ev.preventDefault()
})
document.addEventListener('mousemove', (ev) => {
  if (!caretDragging) return
  const el = $('editor')
  const pos = caretOffsetAt(el, ev.clientX, ev.clientY)
  el.setSelectionRange(Math.min(caretAnchor, pos), Math.max(caretAnchor, pos))
  ev.preventDefault()
})
document.addEventListener('mouseup', () => { caretDragging = false })

// 总管可调用动作：必须在模块加载时注册（不能放进异步启动函数），否则 10 秒内检测不到。
// 参数一律视为不可信输入；每条注册单独保护，一条坏注册不会影响其它动作。
const ID_RE = /^[A-Za-z0-9_-]+$/
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico)$/i
function bad(message) { return { error: { code: 'BAD_ARGS', message } } }
function fail(code, e) { return { error: { code, message: String(e && e.message || e) } } }
function validId(id) { return typeof id === 'string' && ID_RE.test(id) }
function safeHandle(name, fn) {
  try {
    actions.handle(name, async (args, call) => {
      try {
        return await fn(args || {}, call)
      } catch (e) {
        return fail('INTERNAL', e)
      }
    })
  } catch (e) {
    console.warn('action registration failed', name, e)
  }
}

safeHandle('list_notes', async () => {
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: { notes: (await api('/api/notes')).notes } }
  } catch (e) {
    return fail('REQUEST_FAILED', e)
  }
})

safeHandle('read_note', async ({ id }) => {
  if (!validId(id)) return bad('id 必须是非空字符串且只含字母、数字、下划线或连字符')
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: await api('/api/notes/' + id) }
  } catch (e) {
    return fail('NOT_FOUND', e)
  }
})

safeHandle('create_note', async ({ title }) => {
  if (title !== undefined && typeof title !== 'string') return bad('title 必须是字符串')
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    const n = await api('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title || '未命名笔记', content: '' }),
    })
    await loadNotes()
    return { ok: true, output: { id: n.id, title: n.title } }
  } catch (e) {
    return fail('CREATE_FAILED', e)
  }
})

safeHandle('render_publish', async ({ id }) => {
  if (!validId(id)) return bad('id 必须是非空字符串且只含字母、数字、下划线或连字符')
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: await api('/api/publish/' + id) }
  } catch (e) {
    return fail('NOT_FOUND', e)
  }
})

// 可靠入口：通过 acde:open 显式 newWindow:true 打开第二个应用实例，
// 不依赖"从启动器开第二个窗口"这类不可靠路径，用于验证多窗口同步。
safeHandle('open_second_window', async () => {
  try {
    await open('hedgedoc', { kind: 'open-second-window' }, { newWindow: true, size: [1100, 760] })
    return { ok: true, output: { opened: true } }
  } catch (e) {
    return fail('OPEN_FAILED', e)
  }
})

// 核心功能 4：幻灯片渲染。返回后端套模板后的完整 HTML。
safeHandle('render_slides', async ({ id }) => {
  if (!validId(id)) return bad('id 必须是非空字符串且只含字母、数字、下划线或连字符')
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: await api('/api/slides/' + id) }
  } catch (e) {
    return fail('NOT_FOUND', e)
  }
})

// 总管自举会话：把后端签发的 token 存入应用真正使用的 localStorage 键。
safeHandle('login_user', async ({ username, password }) => {
  if (typeof username !== 'string' || !username.trim()) return bad('username 必须是非空字符串')
  if (typeof password !== 'string' || !password) return bad('password 必须是非空字符串')
  try {
    const data = await api('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    token = data.token
    localStorage.setItem(TOKEN_KEY, token)
    await refreshUser()
    return { ok: true, output: { username: data.username } }
  } catch (e) {
    return fail('LOGIN_FAILED', e)
  }
})

safeHandle('register_user', async ({ username, password }) => {
  if (typeof username !== 'string' || !username.trim()) return bad('username 必须是非空字符串')
  if (typeof password !== 'string' || !password) return bad('password 必须是非空字符串')
  try {
    await api('/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    return { ok: true, output: { registered: true } }
  } catch (e) {
    return fail('REGISTER_FAILED', e)
  }
})

// 核心功能 3：base64 图片上传。api() 会发 JSON，这里必须用原生 fetch + FormData。
safeHandle('upload_image', async ({ name, base64 }) => {
  if (typeof name !== 'string' || !name || !IMG_EXT_RE.test(name)) {
    return bad('name 必须是带 png/jpg/jpeg/gif/webp/svg/ico 扩展名的文件名')
  }
  if (typeof base64 !== 'string' || !base64.trim()) return bad('base64 必须是非空字符串')
  try {
    let bytes
    try {
      const bin = atob(base64)
      bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    } catch (e) {
      return bad('base64 解码失败：' + String(e && e.message || e))
    }
    const form = new FormData()
    form.append('file', new Blob([bytes]), name)
    const res = await fetch('/api/upload', { method: 'POST', body: form })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status))
    return { ok: true, output: { url: data.url, name: data.name } }
  } catch (e) {
    return fail('UPLOAD_FAILED', e)
  }
})

// 无需登录、无需后端：直接复用前端 Markdown 渲染器。
safeHandle('render_markdown', async ({ md }) => {
  if (typeof md !== 'string') return bad('md 必须是字符串')
  try {
    return { ok: true, output: { html: render(md) } }
  } catch (e) {
    return fail('RENDER_FAILED', e)
  }
})

safeHandle('update_note', async ({ id, title, content, revision }) => {
  if (!validId(id)) return bad('id 必须是非空字符串且只含字母、数字、下划线或连字符')
  if (typeof title !== 'string') return bad('title 必须是字符串')
  if (typeof content !== 'string') return bad('content 必须是字符串')
  if (typeof revision !== 'number' || !Number.isFinite(revision)) return bad('revision 必须是有限数字')
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    const data = await api('/api/notes/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, content, revision }),
    })
    return { ok: true, output: { id: data.id, revision: data.revision } }
  } catch (e) {
    const msg = String(e && e.message || e)
    if (/conflict/i.test(msg) || /revision/i.test(msg)) return fail('CONFLICT', e)
    return fail('UPDATE_FAILED', e)
  }
})

safeHandle('delete_note', async ({ id }) => {
  if (!validId(id)) return bad('id 必须是非空字符串且只含字母、数字、下划线或连字符')
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    await api('/api/notes/' + id, { method: 'DELETE' })
    return { ok: true, output: { deleted: true } }
  } catch (e) {
    return fail('DELETE_FAILED', e)
  }
})

// 一键自举：注册/登录 demo 账号 → 建示例笔记 → 开第二窗口。子步骤容错，致命失败统一报 BOOTSTRAP_FAILED。
safeHandle('bootstrap_demo', async () => {
  const DEMO_USER = 'demo_agent'
  const DEMO_PASS = 'demo123456'
  const notes = []
  try {
    try {
      await api('/api/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: DEMO_USER, password: DEMO_PASS }),
      })
      notes.push('已注册 demo 账号')
    } catch (e) {
      notes.push('注册跳过（账号已存在或失败）：' + String(e && e.message || e))
    }
    let loggedIn = false
    for (let attempt = 0; attempt < 2 && !loggedIn; attempt++) {
      try {
        const data = await api('/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: DEMO_USER, password: DEMO_PASS }),
        })
        token = data.token
        localStorage.setItem(TOKEN_KEY, token)
        await refreshUser()
        loggedIn = true
        notes.push('已登录 demo 账号')
      } catch (e) {
        if (attempt === 0) {
          // 若第一次注册因「用户名已存在」失败而登录也失败，重试一次注册再登录
          try {
            await api('/api/register', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username: DEMO_USER, password: DEMO_PASS }),
            })
            notes.push('重试注册 demo 账号成功')
          } catch (e2) {
            notes.push('重试注册失败：' + String(e2 && e2.message || e2))
          }
        } else {
          return fail('BOOTSTRAP_FAILED', new Error('demo 账号登录失败：' + String(e && e.message || e)))
        }
      }
    }
    let noteId = ''
    try {
      const md = '# 总管演示笔记\n\n这是一段 **粗体** 演示文字。\n\n- 第一项\n- 第二项\n\n![示例图片](/uploads/demo.png)\n'
      const n = await api('/api/notes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '总管演示笔记', content: md }),
      })
      noteId = n.id
      await loadNotes()
      notes.push('已创建示例笔记 ' + noteId)
    } catch (e) {
      notes.push('创建示例笔记失败（非致命）：' + String(e && e.message || e))
    }
    let opened = false
    try {
      await open('hedgedoc', { kind: 'open-second-window' }, { newWindow: true, size: [1100, 760] })
      opened = true
      notes.push('已打开第二窗口')
    } catch (e) {
      notes.push('打开第二窗口失败（非致命）：' + String(e && e.message || e))
    }
    if (!noteId) return fail('BOOTSTRAP_FAILED', new Error('未能创建示例笔记：' + notes.join('；')))
    console.info('bootstrap_demo', notes.join('；'))
    return { ok: true, output: { noteId, opened } }
  } catch (e) {
    return fail('BOOTSTRAP_FAILED', e)
  }
})

// 第二个实例收到 kind 请求时只显示自己，提示用户在此窗口登录并打开同一篇笔记。
win.on('request', (req) => {
  if (req && req.kind === 'open-second-window') win.show()
})

// 启动：刷新用户态与笔记列表（数据全部在后端 SQLite）
// 无 token（首次启动/已登出）时显示登录卡片，避免出现空白窗口。
;(async () => {
  ensureToken()
  if (!token) {
    showLogin(true)
    return
  }
  await refreshUser()
  if (!token) {
    showLogin(true)
    return
  }
  $('main').classList.add('show')
  await loadNotes()
})()
