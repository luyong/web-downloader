# 网页源代码下载器

一个基于 **Express + Playwright** 的网页源码下载器：输入一个或多个 URL，抓取页面 HTML，解析并下载 CSS、JS、图片等资源，最后保存为 HTML 文件夹、MHTML 或 ZIP。带任务队列、并发控制、失败重试、cron 定时任务和中文 Web UI。

## 功能

- **动态 / 静态抓取**：Playwright 渲染 JS 页面；失败自动回退到静态 `fetch`。
- **资源下载**：CSS、JS、图片、字体、图标、音视频，链接可改写为绝对地址。
- **三种输出**：HTML 文件夹、MHTML 单文件、ZIP 压缩包。
- **批量与队列**：单条 / 批量 URL，默认 3 并发，失败任务可重试。
- **分组模板复用**：批量下载自动生成组 ID，可从历史分组回填 URL 和选项。
- **定时任务**：cron 表达式，按计划创建下载任务。
- **HTML 归档**：把已下载页面的 `index.html` 复制到按日期平铺的目录，方便批量收集源码。
- **中文 UI**：无框架、无构建步骤，由 Express 直接托管。

## 环境要求

- Node.js 18.11+（当前在 Node 24 上验证）
- npm
- 动态渲染需要 Playwright Chromium

## 快速开始

```powershell
cd server
npm install
npx playwright install chromium   # 首次运行
npm start
```

打开 <http://localhost:3005>。停止服务：`Ctrl+C`。

开发模式（文件变化自动重启）：

```powershell
npm run dev
```

历史任务归组（一次性；先停止服务）：

```powershell
npm run backfill-groups -- --dry-run   # 预览
npm run backfill-groups -- --apply     # 写入，自动备份数据库
```

启动需要几秒钟（模块加载 + Playwright），端口出现前稍等。

改端口：

```powershell
$env:PORT = 8080
npm start
```

Linux / macOS：

```bash
PORT=8080 npm start
```

## 界面使用

左侧四个页签：

1. **下载**
   - 输入 URL，点“添加”或“开始下载”。
   - 打开“批量模式”可每行一个 URL，或从 `.txt` / `.csv` 导入。
   - 批量请求会自动生成组 ID；点“从历史分组导入”可回填历史 URL 和配置，不会自动开始下载。
   - 选择输出格式、渲染模式、超时、深度和资源开关。
   - “高级选项”支持 User-Agent、自定义 Headers、Cookies、代理。
2. **任务**
   - 查看队列 / 下载中数量、状态和进度（每 5 秒自动刷新）。
   - 文件格式（ZIP / MHTML）可直接下载；HTML 文件夹需通过任务 API 的 `output_path` 打开目录。
   - 失败任务可重试；任务可删除。
3. **定时**
   - 新建 cron 任务，选择预设或手写表达式，填写 URL。
   - 可查看、禁用、删除；启用 / 修改已存在任务受下方已知问题影响。
4. **设置**
   - 最大并发下载数（1–10，默认 3）。

> 设置页的“默认输出格式”当前未接入保存逻辑，实际以“下载”页选择的格式为准。

## 输出路径

### 下载产物

```text
server/downloads/<hostname>/<YYYY-MM-DD>/<uuid>/
├── <hostname>/                 # HTML 格式
│   ├── index.html
│   ├── assets/
│   └── download-info.json
├── <hostname>.mhtml            # MHTML 格式
└── <hostname>.zip              # ZIP 格式
```

- `<uuid>` 由下载器生成，不是任务 id。
- 每个任务按所选格式只生成其中一种产物。
- 下载目录里的 `<YYYY-MM-DD>` 目前按 UTC 生成。
- 输出的 HTML 会在 `</head>` 前注入 `<meta name="TargetUrl" content="原始下载地址">`（HTML / MHTML / ZIP 三种格式共用同一份 HTML），便于归档或离线页面自描述；已带该标签的页面不会重复注入。

### HTML 归档

`server/scripts/archive-downloads.js` 是手动后处理脚本，不参与下载流程，也不随下载自动执行。它会把已下载的 HTML 页面复制成扁平结构：

```text
server/downloads/<YYYY-MM-DD>/<hostname>.html
server/downloads/<YYYY-MM-DD>/<hostname>_2.html
server/downloads/<YYYY-MM-DD>/<hostname>_<hash8>.html
```

在 `server/` 下运行：

```powershell
npm run archive -- --dry-run   # 预览，不写文件
npm run archive                # 正式复制
npm run archive -- --root D:\some\downloads  # 指定 downloads 根目录
```

规则：

- 只归档 HTML；`.mhtml` / `.zip` 不动。
- 以 `download-info.json` + 同级 `index.html` 识别页面；没有 `download-info.json` 的目录会跳过。
- 日期取 `download-info.json` 的 `downloadedAt` 转本地日期；缺失时用 `index.html` 的修改时间。归档到的是**原下载日期**，不是执行归档的日期。
- 主机名取 `sourceUrl` 的 hostname，失败时用顶层目录名；保留 `www.`。
- 同名冲突依次使用 `_2`、`_3`……`_99`，再追加 8 位 SHA-1；复制使用 `COPYFILE_EXCL`，不会互相覆盖。
- 重复运行会跳过内容相同的目标；两个不同 URL 的 HTML 完全相同时会合并为一份。
- 归档的是纯 `index.html` 源码，不复制 `assets/`；原页面里 `assets/...` 的引用在归档文件中会失效。需要离线渲染请保留下载目录，或使用 MHTML / ZIP。
- 顶层 `YYYY-MM-DD` 目录会被跳过，避免把归档结果当成新源重复归档。
- 归档结果不会写入任务数据库，也不会出现在任务列表里。
- 脚本只读写文件；建议在队列空闲时运行。

## 数据存储

- `server/data/downloader.db`：通过 `sql.js`（WASM）加载的内存数据库，每次写操作后整体落盘；不需要外部数据库服务。
- `server/downloads/`：下载产物和 HTML 归档文件。
- 任务、定时任务、执行日志都存在 SQLite 文件里；下载产物只在文件系统里。

## API

Base URL：`http://localhost:3005/api`

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/download` | 创建下载任务；批量请求返回 `groupId` |
| GET | `/tasks?limit=100` | 任务列表 + 队列状态 |
| GET | `/tasks/:id` | 单个任务 |
| POST | `/tasks/:id/retry` | 重试失败任务 |
| DELETE | `/tasks/:id` | 删除任务及产物 |
| GET | `/download/:id` | 下载已完成产物（仅文件格式） |
| GET | `/groups?limit=50` | 历史批量分组列表 |
| GET | `/groups/:groupId/template?includeAdvanced=false` | 按组生成回填模板（只读） |
| POST | `/schedules` | 新建定时任务 |
| GET | `/schedules` | 定时任务列表 + cron 预设 |
| GET | `/schedules/:id` | 单个定时任务 |
| PUT | `/schedules/:id` | 更新定时任务 |
| DELETE | `/schedules/:id` | 删除定时任务 |
| GET | `/schedules/:id/logs?limit=20` | 执行日志 |
| GET | `/settings` | 当前设置 |
| PUT | `/settings` | 更新最大并发 |

### 创建下载任务

```powershell
$body = @{
  urls = @('https://example.com')
  options = @{
    outputFormat        = 'zip'    # html / mhtml / zip
    useDynamicRendering = $true
    timeout             = 30000    # 毫秒
    includeImages       = $true
    includeCss          = $true
    includeJs           = $true
    convertLinks        = $true
  }
} | ConvertTo-Json -Depth 5

$result = Invoke-RestMethod 'http://localhost:3005/api/download' `
  -Method Post -ContentType 'application/json; charset=utf-8' -Body $body
$result.tasks
```

单条 URL 也可以用 `url = 'https://example.com'`。

### 查询、下载、重试

```powershell
$id = '<task-id>'
Invoke-RestMethod "http://localhost:3005/api/tasks/$id"

# 文件格式（zip / mhtml）可直接下载
Invoke-WebRequest "http://localhost:3005/api/download/$id" -OutFile .\page.zip

# 失败任务重试
Invoke-RestMethod "http://localhost:3005/api/tasks/$id/retry" -Method Post
```

HTML 格式的 `output_path` 是文件夹，`GET /api/download/:id` 会返回 400；请直接打开该目录，或改用 ZIP / MHTML。

### 参数

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `url` / `urls` | — | 二选一；`urls` 为数组，支持批量 |
| `outputFormat` | `html` | `html` 文件夹、`mhtml` 单文件、`zip` 压缩包 |
| `useDynamicRendering` | `true` | `true` 用 Playwright；`false` 直接静态抓取；失败会自动回退 |
| `timeout` | `30000` | 毫秒；UI 里填的是秒，会自动 ×1000 |
| `headers` | `{}` | 额外请求头 |
| `userAgent` | Chrome UA | 不传使用内置 UA |
| `cookies` | `[]` | `[{ "name": "...", "value": "...", "domain": "...", "path": "/" }]` |
| `proxy` | `null` | 仅 Playwright 生效，静态模式忽略 |
| `includeImages` | `true` | 是否下载图片 |
| `includeCss` | `true` | 是否下载 CSS |
| `includeJs` | `true` | 是否下载 JS |
| `convertLinks` | `true` | 相对链接转绝对 URL |
| `depth` | `1` | 参数保留，实际只解析一层 |
| `batch` | `false` | 为 `true` 时即使只有一个 URL 也生成组 ID |

### 历史分组与模板复用

批量请求（`urls` 多于一个，或 `batch: true`）会生成 `groupId`：

```powershell
$body = @{
  urls   = @('https://example.com', 'https://example.org')
  batch  = $true
  options = @{ outputFormat = 'html'; useDynamicRendering = $false }
} | ConvertTo-Json -Depth 5

$result = Invoke-RestMethod 'http://localhost:3005/api/download' `
  -Method Post -ContentType 'application/json; charset=utf-8' -Body $body
$result.groupId
```

查询分组和模板：

```powershell
Invoke-RestMethod 'http://localhost:3005/api/groups'

# includeAdvanced=false 不回填 Headers / Cookies / 代理
Invoke-RestMethod "http://localhost:3005/api/groups/$($result.groupId)/template?includeAdvanced=false"
```

模板接口只读：不会创建任务、不会入队、不会修改产物。  
`includeAdvanced=true` 时会校验整组高级配置是否一致，不一致返回 `409 MIXED_OPTIONS`。

历史任务如果还没有 `group_id`，停止服务后执行一次归组脚本；默认按 60 秒时间窗口和相同 options 聚类：

```powershell
npm run backfill-groups -- --dry-run
npm run backfill-groups -- --apply
```

默认跳过单任务组；需要把单个任务也单独成组时加 `--include-singles`。`--window-seconds <秒>` 可调整聚类窗口。

### 定时任务

```powershell
$body = @{
  name           = '每天 08:00 抓取'
  cronExpression = '0 8 * * *'        # 分 时 日 月 周，服务器本地时间
  urls           = @('https://example.com')
  options        = @{ outputFormat = 'mhtml'; useDynamicRendering = $true; timeout = 30000 }
  enabled        = $true
} | ConvertTo-Json -Depth 5

Invoke-RestMethod 'http://localhost:3005/api/schedules' `
  -Method Post -ContentType 'application/json; charset=utf-8' -Body $body
```

查看 / 禁用 / 日志：

```powershell
Invoke-RestMethod 'http://localhost:3005/api/schedules'
Invoke-RestMethod 'http://localhost:3005/api/schedules/<id>' -Method Put `
  -ContentType 'application/json' -Body '{"enabled":false}'
Invoke-RestMethod 'http://localhost:3005/api/schedules/<id>/logs?limit=10'
```

> 当前版本定时任务有一个已知问题：`scheduler.js` 读取 `schedule.cronExpression`，而数据库返回 `cron_expression`，导致服务重启后已启用的定时任务不会恢复；对已有任务执行 `PUT enabled=true` 可能返回 `pattern must be a string!`。新建后当前进程内可运行，前提是队列已初始化（例如先创建过一次下载任务）。需要长期定时请先修复该处。

### 设置

```powershell
Invoke-RestMethod 'http://localhost:3005/api/settings'
Invoke-RestMethod 'http://localhost:3005/api/settings' -Method Put `
  -ContentType 'application/json' -Body '{"maxConcurrent":2}'
```

`maxConcurrent` 范围 1–10，默认 3，重启后回到默认值。

## 工作流程

```text
POST /api/download
  → routes/api.js          校验、建任务、入队
  → lib/queue.js           排队、并发 3、重试、状态回写
  → lib/downloader.js      抓取 → 解析 → 下载资源 → 改写链接 → 格式化
      → playwright-fetcher / static-fetcher
      → resource-parser
      → link-rewriter
      → formatters/{html,mhtml,zip}
  → data/downloader.db     任务 / 定时 / 日志
```

## 项目结构

```text
web-downloader/
├── public/
│   ├── index.html
│   ├── css/styles.css
│   └── js/app.js
├── server/
│   ├── index.js
│   ├── package.json
│   ├── routes/api.js
│   ├── lib/
│   │   ├── db.js
│   │   ├── queue.js
│   │   ├── downloader.js
│   │   ├── playwright-fetcher.js
│   │   ├── static-fetcher.js
│   │   ├── resource-parser.js
│   │   ├── link-rewriter.js
│   │   ├── scheduler.js
│   │   └── formatters/
│   │       ├── html-formatter.js
│   │       ├── mhtml-formatter.js
│   │       └── zip-formatter.js
│   ├── scripts/archive-downloads.js
│   ├── data/downloader.db        # 运行时生成
│   └── downloads/                # 下载与归档产物
├── AGENTS.md
└── README.md
```

## 已知限制

- **定时任务恢复**：见上文，重启后不会自动恢复；启用已存在任务也可能失败。
- **定时任务依赖队列初始化**：服务启动后如果从未创建过下载任务，定时任务触发时队列可能尚未初始化，任务会失败。
- **HTML 文件夹不能直接通过 API 下载**：`GET /api/download/:id` 返回 400；用 ZIP / MHTML，或打开 `output_path`。
- **归档不含资源**：只复制 `index.html`，`assets/` 不复制；需要离线页面请用 MHTML / ZIP 或保留下载目录。
- **归档按内容去重**：不同 URL 的 HTML 完全相同时只保留一份。
- **`proxy` 仅 Playwright 生效**，静态模式忽略。
- **`depth` 不递归**：只解析主页面一层资源。
- **设置页“默认输出格式”未生效**：实际使用“下载”页选择的格式。
- **无鉴权、无 CORS**：服务默认监听所有网卡，接口能抓取任意 URL；不要暴露到公网。
- **无测试 / 无 lint**：改动后请启动服务，用 UI 或 curl 验证。

## 开发

- 仅 `server/` 是 Node 项目，ESM；所有 npm 命令在 `server/` 下执行。
- 没有测试运行器、linter、打包器；验证方式是启动服务并实际操作 API / UI。
- 更详细的代码约定、架构和已知坑见 [AGENTS.md](AGENTS.md)。
- 归档脚本帮助：`node scripts/archive-downloads.js --help`。
