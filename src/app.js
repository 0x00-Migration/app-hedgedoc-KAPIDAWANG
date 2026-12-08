import { render } from './markdown.js'
import { actions } from 'acde:actions'
import { open } from 'acde:open'
import win from 'acde:window'

const $ = (id) => document.getElementById(id)
const TOKEN_KEY = 'hedgedoc_token'
let token = localStorage.getItem(TOKEN_KEY) || ''
// agent 动作可能在模块变量初始化后才触发，调用时从 localStorage 重新取，避免误判未登录
function ensureToken() {
  const stored = localStorage.getItem(TOKEN_KEY) || ''
  if (stored && stored !== token) token = stored
  return token
}
let notes = []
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
  for (const n of notes) {
    const div = document.createElement('button')
    div.className = 'note-item' + (current && current.id === n.id ? ' active' : '')
    div.type = 'button'
    div.textContent = (n.title || '未命名') + '  ' + new Date(n.updated_at).toLocaleString()
    div.setAttribute('aria-label', '打开笔记：' + (n.title || '未命名'))
    div.onclick = () => openNote(n.id)
    $('noteList').appendChild(div)
  }
}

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

// 总管可调用动作：必须在模块加载时注册（不能放进异步启动函数），否则 10 秒内检测不到
actions.handle('list_notes', async () => {
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: { notes: (await api('/api/notes')).notes } }
  } catch (e) {
    return { error: { code: 'REQUEST_FAILED', message: e.message } }
  }
})
actions.handle('read_note', async ({ id }) => {
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: await api('/api/notes/' + id) }
  } catch (e) {
    return { error: { code: 'NOT_FOUND', message: e.message } }
  }
})
actions.handle('create_note', async ({ title }) => {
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
    return { error: { code: 'CREATE_FAILED', message: e.message } }
  }
})
actions.handle('render_publish', async ({ id }) => {
  if (!ensureToken()) return { error: { code: 'NOT_AUTHENTICATED', message: '请先登录' } }
  try {
    return { ok: true, output: await api('/api/publish/' + id) }
  } catch (e) {
    return { error: { code: 'NOT_FOUND', message: e.message } }
  }
})
// 可靠入口：通过 acde:open 显式 newWindow:true 打开第二个应用实例，
// 不依赖"从启动器开第二个窗口"这类不可靠路径，用于验证多窗口同步。
actions.handle('open_second_window', async () => {
  try {
    await open('hedgedoc', { kind: 'open-second-window' }, { newWindow: true, size: [1100, 760] })
    return { ok: true, output: { opened: true } }
  } catch (e) {
    return { error: { code: 'OPEN_FAILED', message: String(e && e.message || e) } }
  }
})

// 第二个实例收到 kind 请求时只显示自己，提示用户在此窗口登录并打开同一篇笔记。
win.on('request', (req) => {
  if (req && req.kind === 'open-second-window') win.show()
})

// 启动：刷新用户态与笔记列表（数据全部在后端 SQLite）
;(async () => {
  await refreshUser()
  await loadNotes()
})()
