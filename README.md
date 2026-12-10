# HedgeDoc（Dopame OS 版）

一个在 Dopame OS 上运行的协作笔记应用：左边写 Markdown、右边实时预览，支持多窗口同步、图片上传、只读发布页和幻灯片模式，注册登录后有个人笔记历史。

## 安装（预构建 acdev 应用包）

本目录是预构建的 acdev 应用包：`package.json` + `web/`（前端） + `backend/`（Bun 服务）。
评测机将其放入 Dopame OS 的 `~/.local/share/acde/packages/<id>/`，重启登录后在桌面/启动器即可看到应用图标，点击打开即用，无需手动建库、改配置或敲命令。前端、后端、依赖与静态资源已随包携带，不现场安装、不联网。

若要修改源码或自行构建，见下方「本地开发（git clone 后直接运行）」——那是源码仓库流程，与本包的安装方式不同。

## 一、原项目信息

| 项目 | 值 |
|---|---|
| 比赛清单 id | `hedgedoc`（B 档，基础分 20，难度星级 6） |
| 原项目 | HedgeDoc |
| 上游地址 | https://github.com/hedgedoc/hedgedoc |
| 本仓库 | https://github.com/0x00-Migration/app-hedgedoc-KAPIDAWANG |
| 原项目许可证 | AGPL-3.0（保留原项目署名，未复制其源码） |

本交付是为 Dopame OS 重新实现的轻量版本，用原生 HTML + TypeScript（Bun 后端 + bun:sqlite 落盘 SQLite）实现清单要求的核心功能，不依赖外部数据库服务或第三方存储。

## 二、改了什么（相对原项目）

- **单页应用 + 内置后端**：`index.html` + `src/app.js` + `server.ts`（Bun）。所有代码、静态资源都在仓库里，用相对路径，无 `C:\...` 绝对路径。
- **注册即进入**：填用户名、密码点「注册并进入」，自动登录并创建第一篇笔记，直接进编辑器，不用再单独登录。
- **后端 SQLite 持久化**：账号、会话、笔记、上传元数据都存在落盘的 SQLite 数据库里（`bun:sqlite`；Node 回退 `node:sqlite`），库文件和上传目录都在 `$ACDE_APP_DATA`。浏览器 `localStorage` 只保存登录 token，不再镜像业务数据。关闭应用重开，数据都还在；后端是唯一数据源，不依赖浏览器缓存。
  - 为什么不用 npm 的 `sqlite3`：`acdev 1.2.3` 系列明确拒绝 V8 API 原生插件（见 acdev 自带 `guide/backend.md`），写入 `package.json` 会让 `acdev check/build/dev` 直接失败。`bun:sqlite` 是 Bun 内置的原生 SQLite 绑定，是真正的落盘关系数据库。
  - Markdown 渲染器只有一份 `src/markdown.js`，前端预览与后端发布页/幻灯片共用，避免两份副本改一处漏一处。
  - 版本口径：本地开发、CI 与随包 SDK 已统一为官方稳定版 acdev 1.2.3（已用 `acdev sdk update` 对齐 `.acde-sdk`），无版本口径差异。
  - 启动时按序执行 `backend/migrations/*.sql` 并将版本记录到 `schema_migrations` 表；`backend/models/schema.sql` 是数据模型的权威定义。
- **图片存应用数据目录**：上传的图片经后端 `/api/upload` 写入 `$ACDE_APP_DATA/uploads`（单个文件 ≤ 8MB），笔记里插入 `![文件名](/uploads/...)`，重开仍在。
- **只读发布页由后端模板渲染**：点「只读发布页」，后端读取随包携带的 `backend/templates/publish.html`，替换标题、用共享 Markdown 渲染器生成正文后返回 HTML，前端在应用内直接展示，点「关闭」返回。不依赖系统弹窗，适配 Dopame OS 应用窗口环境。
- **幻灯片由后端模板渲染**：点「幻灯片模式」，前端调 `/api/slides/:id`，后端按空行分页、套 `backend/templates/slides.html` 渲染后返回各页 HTML；前端只负责翻页展示。
- **退出登录彻底清空**：停止同步、清空笔记列表/编辑器/预览/状态、删除本地 token，回到干净未登录界面。

## 三、服务

无外部服务、无现场安装依赖。后端随应用一起启动，端口与静态资源由 acdev 运行时管理。所有依赖在仓库内（含 `.acde-sdk`），按 `acde.config.jsonc` 组装即可运行。

## 四、安装

### 4.1 评测机 / 正式安装

评测机用 Linux 版 acdev 按本仓库的 `acde.config.jsonc` 和文件结构现场组装（交付的是「配方」，不是本地打好的包）。安装完成并在 Dopame OS 桌面/启动器出现 **HedgeDoc** 图标后，点击打开即可使用，无需手动建库、改配置或敲命令。

### 4.2 本地开发（git clone 后直接运行）

适合把仓库 clone 到自己机器、改代码并用 `acdev dev` 本地预览；官方口径是 **Bun 1.4+、acdev CLI 1.2.3**。`bun install` 只安装 `@acde/api`（指向仓库内 `.acde-sdk`），后端用 Bun 内置的 `bun:sqlite`，不需要另装数据库或原生 SQLite 插件。

```bash
# 1) 环境：先装 Bun 1.4+（https://bun.sh），再装 acdev CLI 1.2.3
curl -fsSL https://dl.0x00.community/acdev/install.sh | sh -s -- --version 1.2.3

# 2) 拉仓库并安装依赖
git clone https://github.com/0x00-Migration/app-hedgedoc-KAPIDAWANG.git
cd app-hedgedoc-KAPIDAWANG
bun install

# 3) 自检并运行（改代码会自动刷新）
acdev doctor          # 检查 acdev/运行时/项目依赖是否就绪，按提示修复
acdev check           # 校验清单：应输出 ok: hedgedoc, app
acdev dev             # 启动本地 Dopame 会话，按终端提示打开应用窗口
```

数据落盘在应用私有目录 `$ACDE_APP_DATA`（SQLite 库 + 上传图片），本地开发首次启动会自动建库并执行 `backend/migrations/*.sql`。按「五、核心功能怎么验」注册账号后即可使用。

## 五、核心功能怎么验（评测 Agent 照着点）

> 前提：在干净 Dopame OS 上只安装本应用。提前准备一个本地图片文件（如 `test.png`）用于第 3 条。

### 1. 新建笔记，左边编辑右边实时预览 Markdown

1. 打开 HedgeDoc，点右上角「登录 / 注册」。
2. 在「用户名」填 `tester`，「密码」填 `123456`，点「注册并进入」。
3. 看到左侧出现「我的笔记」列表和一篇「我的第一篇笔记」，右侧进入编辑器。
4. 点左侧「+ 新建笔记」，得到一篇新笔记。
5. 在左侧编辑框输入：

   ```
   # 标题测试

   这是 **粗体** 和 *斜体*。
   ```

**预期结果**：右侧预览区实时出现一级标题「标题测试」、粗体「粗体」、斜体「斜体」，无需点保存或刷新。底部状态栏显示「已保存 · 时间」。

### 2. 两个窗口编辑同一篇笔记，内容实时同步

1. 保持第一个窗口开着，并打开该笔记。
2. 调用总管动作 `open_second_window`（评测 Agent 执行 `acdev action hedgedoc open_second_window '{}'`；或让总管执行该动作），得到第二个 HedgeDoc 窗口；在新窗口登录并打开**同一篇**笔记（左侧列表中标题相同的那条）。这是可靠入口，不依赖从启动器重复点击。
3. 在第一个窗口的编辑框末尾追加一行文字（例如 `同步测试ABC`），把鼠标移出编辑框（点一下预览区）。
4. 不刷新第二个窗口，等待约 2 秒。

**预期结果**：第二个窗口的编辑框和预览里出现刚才追加的文字，状态栏显示「已同步其他窗口的修改」。反向操作（在第二个窗口输入）同样会同步回第一个窗口。

### 3. 上传图片插入笔记，正常显示（存本地）

1. 打开任一笔记，把光标放到编辑框末尾。
2. 点工具栏「🖼 上传图片」。
3. 在系统文件选择器里选中准备好的本地图片 `test.png`。
4. 等待上传完成。

**预期结果**：编辑框里出现一行 `![test.png](/uploads/...)`，右侧预览区显示这张图片（不是 broken image 占位符）。关闭应用再打开同一篇笔记，图片仍然显示（存在本地，不是外链）。

### 4. 以只读发布页和幻灯片模式查看

1. 打开一篇有标题和若干段落的笔记（段落之间用空行分隔）。
2. 点左侧「只读发布页」。
3. 看完后点发布页右上角「关闭」。

   **预期结果**：出现一个占满窗口的只读页面，顶部是笔记标题，正文是渲染好的 Markdown（标题、粗体、列表等），没有可编辑的输入框；点「关闭」回到编辑器。

4. 点左侧「幻灯片模式」。
5. 点「下一页」「上一页」，最后点「退出」。

   **预期结果**：进入全屏幻灯片视图，按空行把笔记拆成多页，页码显示「当前页 / 总页数」（如 `2 / 3`）；翻页内容随之切换；点「退出」回到编辑器。

### 5. 注册登录后在历史列表看到自己的笔记

1. 点右上角「退出」，页面清空并回到未登录界面。
2. 点「登录 / 注册」，用刚才的账号 `tester` / `123456` 点「登录」。
3. 查看左侧「我的笔记」列表。

**预期结果**：登录成功后回到编辑器，左侧列表里有之前创建的全部笔记（含标题和修改时间），点任意一条能重新打开其内容。关闭应用重开后重复登录，笔记仍在。

## 六、新功能（Dopame OS 版新增，计 4 项）

> 口径：以下 4 项是原 HedgeDoc 没有、本次 Dopame 版**新增、实际可用、有实际用途**的功能，按「用途 + 干净环境验证步骤（做什么 → 看到什么）」列出。其中 2 项是真实 UI 新功能（写在 `index.html` + `src/app.js` + `server.ts`），2 项是通过动作暴露的新能力。`bootstrap_demo`、`update_note`、`delete_note`、`render_slides`、`render_markdown` 等是配套动作，不另计入这 4 项。不声称是上游原生功能。

### 新功能 1：笔记全文搜索（UI：`搜索笔记` 输入框）

- **用途**：原版只有标题列表、无法按正文内容查找。新增左侧「搜索笔记」输入框 + 后端 `/api/search`，按标题**和正文**全文匹配，命中项显示摘要片段，输入即过滤（300ms 防抖）。这是真实 UI 新功能，不依赖总管动作。
- **干净环境验证**：① 干净环境安装本应用，注册 `tester` / `123456`，新建一篇笔记，正文写「这是唯一的关键字 PROBE_XYZ 段落」→ ② 在左侧「搜索笔记」框输入 `PROBE_XYZ` → ③ 看到列表只剩该笔记，条目下方显示「搜索命中：…PROBE_XYZ…」摘要 → ④ 清空搜索框，列表恢复全部笔记。

### 新功能 2：导出当前笔记为 .md（UI：`⬇ 导出 .md` 按钮）

- **用途**：原版没有把笔记导出为本地 Markdown 文件的能力。新增工具栏按钮，把当前笔记标题作为一级标题、正文作为内容，生成 `.md` 文件下载，纯前端 Blob 实现。这是真实 UI 新功能。
- **干净环境验证**：① 打开一篇标题为「导出测试」、正文含 `# 内容` 的笔记 → ② 点工具栏「⬇ 导出 .md」→ ③ 浏览器/GUEST 下载目录出现 `导出测试.md`，内容首行为 `# 导出测试`，其后是编辑器正文 → ④ 状态栏显示「已导出：导出测试.md」。

### 新功能 3：总管自举会话（动作 `login_user` / `register_user`）

- **用途**：原文 HedgeDoc 依赖人类先在 UI 登录，总管调用业务动作会因 `NOT_AUTHENTICATED` 失败。新增动作让总管自己注册账号、登录并把 token 写入应用真正使用的 `localStorage` 键 `hedgedoc_token`，随后所有业务动作可直接调用。
- **干净环境验证**：① 在干净 Dopame OS 只安装本应用，不打开 UI 登录 → ② 执行 `acdev action hedgedoc login_user '{"username":"tester","password":"123456"}' --session vm`（若账号不存在，先 `register_user`）→ ③ 看到 `{ok:true,output:{username:"tester"}}` → ④ 紧接着 `acdev action hedgedoc list_notes '{}' --session vm` 能返回笔记列表而不再报 `NOT_AUTHENTICATED`。

### 新功能 4：图片上传动作（`upload_image`）

- **用途**：核心功能 3 原本只能由人点文件选择器上传；动作让总管把 base64 图片直接写入后端本地上传目录，拿到可插入 Markdown 的 `/uploads/...` URL，无需人工介入。
- **干净环境验证**：① 准备一张 `test.png` 并取 base64 → ② 执行 `acdev action hedgedoc upload_image '{"name":"test.png","base64":"<base64>"}' --session vm` → ③ 看到 `{ok:true,output:{url:"/uploads/xxxx.png",name:"test.png"}}` → ④ 在笔记中插入 `![test.png](/uploads/xxxx.png)`，右侧预览显示该图片；重启应用后图片仍在（本地存储）。

> 配套动作（不计入新功能）：`bootstrap_demo` 一键演示自举、`update_note` / `delete_note` 笔记编辑与删除、`render_slides` / `render_markdown` 渲染动作、`open_second_window` 多窗口入口，均见第八章。原有适配（注册即进入、SQLite 持久化、多窗口同步、应用内发布页、退出清空）保持有效，验证步骤见第五、七、八章。

## 七、总管能操作（+10）

**总管口径**：按官方 FAQ Q16–Q22，第三方应用运行在**独立进程**，总管的屏幕/控件工具看不到应用内部控件，因此「总管能操作」同样通过 `acde.config.jsonc` 声明、`acde:actions` 注册的**动作**来验证——这些已声明动作就是总管操作本应用的确定入口（不依赖截图/像素点击）。页面控件仍使用原生元素并带可读名称，状态变化以文字呈现，控件名称与语义树**逐字一致**：

- 按钮：「登录 / 注册」「退出」「注册并进入」「登录」「+ 新建笔记」「只读发布页」「幻灯片模式」「🖼 上传图片」「⬇ 导出 .md」「上一页」「下一页」「退出」（幻灯片模式内）「关闭」（发布页内）。
- 输入框（aria-label）：「用户名」「密码」「笔记标题」「Markdown 编辑器」（占位符「# 用 Markdown 写笔记…」）、「搜索笔记」（占位符「搜索笔记（标题/正文）」）。
- 笔记列表项显示标题与时间，可直接点选。
- 状态栏文字反馈：「就绪」「编辑中…」「已保存 · 时间」「已同步其他窗口的修改」「图片已上传」「上传失败：…」等。

动作与 5 条核心功能的对应关系（均可通过 `acdev action` 由总管执行）：

| 核心功能 | 对应操作动作 |
|---|---|
| 1. Markdown 编辑与实时预览 | `render_markdown`、`create_note`、`read_note`、`update_note` |
| 2. 两窗口同步 | `open_second_window`、`read_note`、`update_note`（revision 冲突检测） |
| 3. 图片上传并本地保存 | `upload_image` |
| 4. 只读发布页与幻灯片 | `render_publish`、`render_slides` |
| 5. 注册登录与历史列表 | `register_user`、`login_user`、`list_notes`、`bootstrap_demo`、`delete_note` |

> 核心功能第 1–5 条的人工 UI 步骤见「五、核心功能怎么验」；总管验证按第八章的表格调用动作，观察 do → see 结果。

## 八、总管能调用（+15）

`acde.config.jsonc` 声明了 **13 个动作**，页面在模块加载时用 `acde:actions` 的 `handle()` 注册处理函数（每条注册独立保护，一条失败不影响其它动作；参数一律视为不可信输入并校验）。总管（或 `acdev action hedgedoc <动作> '<JSON>' --session vm`）即可调用；guest 会话加 `--session vm`。

> 前置：`login_user` 可让总管自举会话（把 token 写入应用使用的 `hedgedoc_token` localStorage 键）；其余需登录的业务动作在未登录时返回 `{error:{code:NOT_AUTHENTICATED}}`。`render_markdown`、`upload_image`、`open_second_window` 不要求登录；`upload_image` 写本地文件，不依赖会话。

| 动作名 | 对应核心功能 | 测试数据（JSON） | 预期结果（do → see） | guest 自测命令 |
|---|---|---|---|---|
| `list_notes` | 5 历史列表 | `{}`（先 `login_user`） | do：列出可见笔记 → see：`{ok:true,output:{notes:[{id,title,updated_at,owner},…]}}`，按更新时间倒序 | `acdev action hedgedoc list_notes '{}' --session vm` |
| `read_note` | 1 读笔记 | `{"id":"<先 list_notes 取>"}` | do：按 id 读取 → see：`{ok:true,output:{id,title,content,revision}}` | `acdev action hedgedoc read_note '{"id":"<id>"}' --session vm` |
| `create_note` | 1 新建笔记 | `{"title":"动作测试"}` | do：新建 → see：`{ok:true,output:{id,title}}`，左侧列表出现该标题 | `acdev action hedgedoc create_note '{"title":"动作测试"}' --session vm` |
| `render_publish` | 4 只读发布页 | `{"id":"<先 list_notes 取>"}` | do：生成发布页 → see：`{ok:true,output:{html:"<!doctype html>…"}}`，标题已替换、正文已渲染、无编辑控件 | `acdev action hedgedoc render_publish '{"id":"<id>"}' --session vm` |
| `open_second_window` | 2 多窗口同步 | `{}` | do：打开第二个实例 → see：`{ok:true,output:{opened:true}}`，出现第二个 HedgeDoc 窗口（两窗口登录同账号、打开同一笔记即可看到同步） | `acdev action hedgedoc open_second_window '{}' --session vm` |
| `render_slides` | 4 幻灯片 | `{"id":"<先 list_notes 取>"}` | do：生成幻灯片 → see：`{ok:true,output:{html:"<section class=\"slide\">…"}}`，按空行分页 | `acdev action hedgedoc render_slides '{"id":"<id>"}' --session vm` |
| `login_user` | 5 登录（自举） | `{"username":"tester","password":"123456"}` | do：登录并把 token 存入 `hedgedoc_token` → see：`{ok:true,output:{username:"tester"}}`，随后业务动作可用 | `acdev action hedgedoc login_user '{"username":"tester","password":"123456"}' --session vm` |
| `register_user` | 5 注册 | `{"username":"agent_new","password":"123456"}` | do：注册账号 → see：`{ok:true,output:{registered:true}}`；已存在返回 `REGISTER_FAILED` | `acdev action hedgedoc register_user '{"username":"agent_new","password":"123456"}' --session vm` |
| `upload_image` | 3 图片上传 | `{"name":"test.png","base64":"<png 文件 base64>"}` | do：把 base64 图片写入本地上传目录 → see：`{ok:true,output:{url:"/uploads/xxxx.png",name:"test.png"}}`，笔记中插 `![test.png](/uploads/...)` 可见 | `acdev action hedgedoc upload_image '{"name":"test.png","base64":"<base64>"}' --session vm` |
| `render_markdown` | 1 渲染预览 | `{"md":"# 标题\n\n这是 **粗体** 和 - 列表项"}` | do：前端渲染 Markdown → see：`{ok:true,output:{html:"<h1>标题</h1>...<strong>粗体</strong>..."}}`，无登录/后端依赖 | `acdev action hedgedoc render_markdown '{"md":"# 标题\\n\\n**粗体**"}' --session vm` |
| `update_note` | 1 编辑保存 / 2 冲突 | `{"id":"<id>","title":"改后标题","content":"# 改后\n新内容","revision":0}` | do：PUT 保存 → see：`{ok:true,output:{id,revision:1}}`；revision 落后返回 `CONFLICT` | `acdev action hedgedoc update_note '{"id":"<id>","title":"改后标题","content":"新内容","revision":0}' --session vm` |
| `delete_note` | 1 删除笔记 | `{"id":"<先 create_note 取>"}` | do：删除 → see：`{ok:true,output:{deleted:true}}`，列表中该笔记消失 | `acdev action hedgedoc delete_note '{"id":"<id>"}' --session vm` |
| `bootstrap_demo` | 1–5 演示自举 | `{}` | do：注册/登录 demo 账号、建「总管演示笔记」、开第二窗口 → see：`{ok:true,output:{noteId:"<id>",opened:true}}`，出现标题为「总管演示笔记」的笔记与第二个窗口 | `acdev action hedgedoc bootstrap_demo '{}' --session vm` |

> 参数校验：id 必须匹配 `^[A-Za-z0-9_-]+$`；title/content/md 必须是字符串；不符合返回 `{error:{code:"BAD_ARGS"}}`。`login_user` 让总管完全自举，无需人工先在 UI 登录。`bootstrap_demo` 使用固定 demo 账号 `demo_agent` / `demo123456`，子步骤容错；仅当无法登录或无法创建示例笔记时返回 `BOOTSTRAP_FAILED`。

## 九、AI 工具

开发过程中使用 AI 辅助完成 Dopame OS 适配、持久化方案、发布页改造与本文档编写；应用运行时不调用任何外部 AI 接口。

## 十、已知问题与边界

- 多窗口同步通过 `multiple: true` 与 `open_second_window` 动作（内部 `acde:open` 显式 `newWindow:true`）打开第二个应用实例；未依赖启动器重复点击。若平台不允许新窗口，动作返回 `OPEN_FAILED`，此时第 2 条核心功能无法完成，需在 guest 实测确认。
- 数据持久化由后端 SQLite 负责（库文件 `$ACDE_APP_DATA/hedgedoc.sqlite`）。同名账号在不同窗口同时编辑时以「最后写入 + revision 冲突重载」策略处理：另一个窗口保存后，本窗口会检测到更新的 revision 并同步覆盖。
- 图片上传单个文件 ≤ 8MB，超出会返回 413，状态栏提示「上传失败」；只接受 png/jpg/gif/webp/svg/ico 扩展名。
- 这是面向清单核心功能的轻量实现，不是原 HedgeDoc 的完整功能移植（不含团队、权限、插件等）。
- 按 acdev 1.2.3（官方稳定版）的要求使用 Bun 内置的 `bun:sqlite`（Node 回退 `node:sqlite`）而非 npm `sqlite3`；后者是 V8 原生插件，会被 `acdev check/build/dev` 拒绝。

## 验收记录（Dopame guest 实测，2026-12-10）

> 以下来自真实 Dopame OS guest 的逐条 UI 实操（每项目独立全新 overlay，只装本应用）；证据为 `acdev inspect` 语义树 / 截图 / `acdev action` 返回 JSON。本地自测不等同主办方按 main 截止版重新打包的最终验收。

### 核心功能 5/5 通过

| # | 核心功能 | 结果 | guest 语义树证据 |
|---|---|---|---|
| 1 | 左编辑右实时预览 Markdown | 通过 | 输入 `# 测试标题`/粗体/斜体/链接，右侧实时出现 `heading`/`text`/`link`，状态「已保存」 |
| 2 | 两窗口编辑同一笔记实时同步 | 通过 | `hedgedoc#1`/`#2` 两个真实窗口；窗口 1 追加 `SYNC_MARKER_12345`，窗口 2 未刷新即出现该标记与预览 |
| 3 | 上传图片插入笔记，本地显示 | 通过 | GTK portal 选 `/home/tester/test.png` → 编辑器插入 `![test.png](/uploads/krthyps7.png)`，预览 `img "test.png"` |
| 4 | 只读发布页 + 幻灯片模式 | 通过 | 只读视图无编辑器；幻灯片 `text "1 / 3"`、`上一页`/`下一页`，翻到 `2 / 3` 正常 |
| 5 | 注册登录后在历史列表看到笔记 | 通过 | 注册 alice 后 `👤 alice` + `list "笔记列表"` → `button "打开笔记：我的第一篇笔记"`；关窗重开后仍在 |

判定：完整打包（随包 backend `server.js`，port 3000 由私有 socket 接管）、独立运行、功能完整（5/5）。未验证/边界：总管加分未在 guest 中由 Dopame 总管实际按清单调用/操作，只做了 `acdev action` 与 UI 语义验证。
