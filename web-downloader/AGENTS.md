# Project Guidelines

Web page source downloader: an Express (ESM) API plus a dependency-free vanilla JS UI. UI copy, comments, and log messages are Chinese (zh-CN) — keep new user-facing strings in Chinese.

## Build and Run

- Only `server/` is a Node project (`"type": "module"`). Run all npm commands from `server/`.
- Install: `npm install`. Start: `npm run dev` (`node --watch index.js`) or `npm start`.
- Server listens on `http://localhost:3005` (`PORT` env overrides). It serves `public/` statically and mounts `/api` → `server/routes/api.js`.
- First run on a new machine needs a Playwright browser: `npx playwright install chromium`.
- Archive downloaded HTML pages: `npm run archive -- --dry-run` to preview, `npm run archive` to copy. See "HTML Archive" below.
- No test runner, linter, or bundler exists. Verify changes by starting the server and exercising the API with `curl` or the UI.

## Architecture

Request flow:
`routes/api.js` → `lib/queue.js` → `lib/downloader.js` → `playwright-fetcher.js` (falls back to `static-fetcher.js`) → `resource-parser.js` → `link-rewriter.js` → `formatters/{html,mhtml,zip}-formatter.js`.

- `server/index.js` bootstraps `initDb()` → `initScheduler()` → `listen`.
- `downloadQueue` is a singleton initialized lazily by `ensureQueueInitialized()` in `routes/api.js` — **not** at boot. Any caller of `downloadQueue.add()` must ensure initialization, or `queue.downloader` is `null` and task execution throws.
- `scheduler.js` restores enabled cron jobs at boot and creates tasks from them; those jobs can fire before the queue is ready. Guard `processQueue()` / `executeTask()` against a null downloader when touching queue startup.
- Storage:
  - SQLite via `sql.js` (WASM, in-memory) at `server/data/downloader.db`. `db.js` re-exports the whole DB file on **every** write (`saveDb()`), so keep writes coarse-grained.
  - Download artifacts go to `server/downloads/<hostname>/<YYYY-MM-DD>/<uuid>/`. The folder uuid is generated inside `downloader.js`, not the task id.
  - Archived HTML goes to `server/downloads/<YYYY-MM-DD>/<hostname>.html` (flat daily layout, separate from task outputs). Only `scripts/archive-downloads.js` writes this layout.
- Key files: `server/lib/db.js` (tables + mappers), `server/lib/queue.js` (concurrency/retry), `server/lib/downloader.js` (pipeline orchestration), `server/scripts/archive-downloads.js` (HTML archive CLI), `public/js/app.js` (all UI logic).

## HTML Archive

`server/scripts/archive-downloads.js` is a standalone post-processing CLI. It archives already-downloaded HTML pages into the flat daily layout; it is not part of the API/queue pipeline and does not touch the DB, formatters, or task state.

- Run from `server/`: `npm run archive -- --dry-run` to preview, `npm run archive` to copy. `--root <dir>` overrides the downloads root for fixtures. No date override or MHTML/ZIP handling exists.
- Source discovery: for each top-level directory under `server/downloads/`, find `download-info.json` files and use the sibling `index.html`. Pages without `download-info.json` are skipped.
- Date: `download-info.json.downloadedAt` converted to the server's local date (fallback: `index.html` mtime). This is the original download date, not the archive run date.
- Hostname: `sourceUrl` hostname, falling back to the top-level directory name. Sanitized, truncated to 100 chars; Windows reserved names are prefixed with `_`.
- Naming: `<hostname>.html`, then `<hostname>_2.html` … `<hostname>_99.html`, then a name with an 8-char SHA-1 suffix. Copies use `COPYFILE_EXCL`; reruns skip when the target already has identical content.
- Only HTML is archived; `.mhtml` / `.zip` outputs are ignored.
- Top-level `YYYY-MM-DD` directories are skipped, so the script never treats its own archive as source.
- Filesystem-only: safe to run while the server is up, but run when the queue is idle to avoid reading partial outputs.

## Conventions

- ESM everywhere: named exports, singletons (`downloadQueue`, `taskDb`, `scheduleDb`), and `__dirname` derived from `import.meta.url`. There is no CommonJS.
- Naming boundary: HTTP/API JSON is camelCase (`outputFormat`, `cronExpression`, `useDynamicRendering`); DB columns are snake_case (`output_format`, `cron_expression`). Convert in `db.js` / `queue.js` / `scheduler.js` — fetchers and formatters only see camelCase options.
- `taskDb.update()` builds the `SET` clause from object keys. Pass only real snake_case column names.
- Fetchers return `{ html, content: Buffer, contentType, url, headers }`. Formatters take `(taskDir, baseFilename, html, resources, sourceUrl)` and return the output path; they must not fetch anything.
- Report progress through `onProgress(0-100)`; reuse the existing staged values (5 → 20 → 30 → 80 → 85 → 90 → 100).
- Frontend is one file, `public/js/app.js`: `API` client + `state` + `elements` map. Functions referenced by inline `onclick` must be assigned to `window`. No frameworks or build step.

## Pitfalls

- `proxy` is accepted by `static-fetcher.js` but ignored (no proxy agent dependency installed); only Playwright honors it.
- `depth` is accepted and passed around but resource parsing is single-level only.
- The `resources` DB table exists but is never populated.
- Progress callbacks update the DB per downloaded resource, and each update rewrites the entire DB file — avoid adding more per-resource writes.
- `GET /api/download/:id` returns 400 for folder outputs (HTML format); clients must request ZIP or MHTML for a direct file download.
- Resource filenames are flattened into a single `assets/` folder and may collide across hosts; HTML replacement is a global string replace.
- Archived HTML is source-only: `assets/` is not copied, so `assets/...` references in the archived file break. Use the original download folder or MHTML/ZIP for offline rendering.
- The archive script dedupes by content, so two different URLs with byte-identical HTML collapse into one archived file.
- Pages without `download-info.json` are not archived by the script.
