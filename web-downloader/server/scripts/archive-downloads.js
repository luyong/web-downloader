/**
 * 将已下载的 HTML 页面归档到按日期平铺的目录。
 *
 * 归档规则：
 *   server/downloads/<YYYY-MM-DD>/<主机名>.html
 *
 * 只读取现有 downloads 目录，不改下载链路、数据库和任务状态。
 *
 * 用法：
 *   node scripts/archive-downloads.js
 *   node scripts/archive-downloads.js --dry-run
 */

import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.join(__dirname, '../downloads');
const DATE_DIR_RE = /^\d{4}-\d{2}-\d{2}$/;

function printHelp() {
  console.log(`用法: node scripts/archive-downloads.js [选项]

将已下载的 HTML 页面复制到:
  server/downloads/<YYYY-MM-DD>/<主机名>.html

选项:
  -n, --dry-run     只预览，不写入文件
      --root <目录>  指定 downloads 目录（默认: server/downloads）
  -h, --help        显示帮助

说明:
  - 日期取 download-info.json 里的 downloadedAt（本地日期）
  - 同名冲突依次使用 _2、_3…，超过 99 个后追加 8 位哈希
  - 重复运行不会重复复制内容相同的页面
`);
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    help: false,
    root: DEFAULT_ROOT
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--dry-run' || arg === '-n') {
      options.dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--root') {
      const value = argv[++i];
      if (!value) throw new Error('--root 需要指定目录');
      options.root = path.resolve(value);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  return options;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function localDateString(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function sanitizeHostname(hostname) {
  let name = String(hostname || '')
    .replace(/^\[|\]$/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f%]/g, '_')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .trim();

  if (!name) name = 'unknown';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = `_${name}`;

  name = name.slice(0, 100).replace(/[. ]+$/g, '');
  return name || 'unknown';
}

function displayPath(root, target) {
  return path.relative(root, target).split(path.sep).join('/');
}

function* candidateNames(base, hash8) {
  yield `${base}.html`;
  for (let i = 2; i <= 99; i++) yield `${base}_${i}.html`;
  yield `${base}_${hash8}.html`;
  for (let i = 2; i <= 99; i++) yield `${base}_${hash8}_${i}.html`;
}

async function pathExists(target) {
  try {
    await fs.promises.access(target);
    return true;
  } catch {
    return false;
  }
}

async function hashFile(filePath) {
  const hash = createHash('sha1');
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function sameContent(srcPath, destPath, srcSize) {
  try {
    const destStat = await fs.promises.stat(destPath);
    if (!destStat.isFile() || destStat.size !== srcSize) return false;

    const [srcHash, destHash] = await Promise.all([
      hashFile(srcPath),
      hashFile(destPath)
    ]);
    return srcHash === destHash;
  } catch {
    return false;
  }
}

async function collectInfoFiles(dir, infoFiles) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    console.warn(`[警告] 无法读取目录 ${dir}: ${error.message}`);
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectInfoFiles(fullPath, infoFiles);
    } else if (entry.isFile() && entry.name === 'download-info.json') {
      infoFiles.add(fullPath);
    }
  }
}

async function collectPages(root) {
  const pages = [];
  const infoFiles = new Set();
  const seenIndexFiles = new Set();
  const entries = await fs.promises.readdir(root, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.')) continue;
    // 新归档的日期目录不作为源目录，避免重复归档
    if (DATE_DIR_RE.test(entry.name)) continue;
    await collectInfoFiles(path.join(root, entry.name), infoFiles);
  }

  for (const infoPath of infoFiles) {
    const outputDir = path.dirname(infoPath);
    const indexPath = path.join(outputDir, 'index.html');

    let indexStat;
    try {
      indexStat = await fs.promises.stat(indexPath);
    } catch {
      continue;
    }
    if (!indexStat.isFile()) continue;
    if (seenIndexFiles.has(indexPath)) continue;
    seenIndexFiles.add(indexPath);

    let info = {};
    try {
      const raw = await fs.promises.readFile(infoPath, 'utf8');
      info = JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (error) {
      console.warn(`[警告] 无法解析 ${displayPath(root, infoPath)}: ${error.message}`);
      continue;
    }

    const relativeIndex = path.relative(root, indexPath);
    if (!relativeIndex || relativeIndex.startsWith('..')) continue;
    const hostDirName = relativeIndex.split(path.sep)[0];

    let hostname = '';
    if (typeof info.sourceUrl === 'string' && info.sourceUrl) {
      try {
        hostname = new URL(info.sourceUrl).hostname;
      } catch {
        hostname = '';
      }
    }
    if (!hostname) hostname = hostDirName;

    let downloadedAt = null;
    if (typeof info.downloadedAt === 'string') {
      const parsed = new Date(info.downloadedAt);
      if (!Number.isNaN(parsed.getTime())) downloadedAt = parsed;
    }
    if (!downloadedAt) downloadedAt = indexStat.mtime;

    pages.push({
      srcPath: indexPath,
      srcSize: indexStat.size,
      hostname: sanitizeHostname(hostname),
      dateStr: localDateString(downloadedAt),
      sourceId: (typeof info.sourceUrl === 'string' && info.sourceUrl)
        ? info.sourceUrl
        : relativeIndex.split(path.sep).join('/'),
      timestamp: downloadedAt.getTime(),
      display: displayPath(root, indexPath)
    });
  }

  pages.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    return a.display.localeCompare(b.display);
  });

  return pages;
}

async function archivePage(page, options) {
  const dateDir = path.join(options.root, page.dateStr);
  const hash8 = createHash('sha1').update(page.sourceId).digest('hex').slice(0, 8);
  let dateDirReady = false;

  for (const name of candidateNames(page.hostname, hash8)) {
    const targetPath = path.join(dateDir, name);

    if (options.dryRun) {
      if (!(await pathExists(targetPath))) {
        return { status: 'would-copy', targetPath };
      }
      if (await sameContent(page.srcPath, targetPath, page.srcSize)) {
        return { status: 'skip', targetPath };
      }
      continue;
    }

    if (!dateDirReady) {
      await fs.promises.mkdir(dateDir, { recursive: true });
      dateDirReady = true;
    }

    try {
      await fs.promises.copyFile(page.srcPath, targetPath, fs.constants.COPYFILE_EXCL);
      return { status: 'copied', targetPath };
    } catch (error) {
      if (error.code === 'EEXIST' || error.code === 'EISDIR') {
        if (await sameContent(page.srcPath, targetPath, page.srcSize)) {
          return { status: 'skip', targetPath };
        }
        continue;
      }
      throw error;
    }
  }

  throw new Error(`无法为 ${page.hostname} 分配唯一文件名`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return 0;
  }

  let rootStat;
  try {
    rootStat = await fs.promises.stat(options.root);
  } catch {
    console.error(`[错误] downloads 目录不存在: ${options.root}`);
    return 1;
  }
  if (!rootStat.isDirectory()) {
    console.error(`[错误] 不是目录: ${options.root}`);
    return 1;
  }

  console.log(`[扫描] ${options.root}`);
  const pages = await collectPages(options.root);
  console.log(`[扫描] 发现 ${pages.length} 个 HTML 页面`);

  if (pages.length === 0) {
    console.log('[完成] 没有需要归档的页面');
    return 0;
  }

  let copied = 0;
  let skipped = 0;
  let failed = 0;

  for (const page of pages) {
    try {
      const result = await archivePage(page, options);
      const target = displayPath(options.root, result.targetPath);

      if (result.status === 'copied') {
        copied++;
        console.log(`[归档] ${target}`);
      } else if (result.status === 'skip') {
        skipped++;
        console.log(`[跳过] ${target}（已存在且内容一致）`);
      } else {
        console.log(`[预览] ${page.display} -> ${target}`);
      }
    } catch (error) {
      failed++;
      console.error(`[失败] ${page.display}: ${error.message}`);
    }
  }

  if (options.dryRun) {
    console.log(`[完成] 预览 ${pages.length} 个，未写入文件`);
  } else {
    console.log(`[完成] 复制 ${copied}，跳过 ${skipped}，失败 ${failed}`);
  }

  return failed > 0 ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(`[错误] ${error.message}`);
    process.exitCode = 1;
  });
