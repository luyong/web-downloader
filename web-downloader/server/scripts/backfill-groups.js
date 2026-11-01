/**
 * One-time maintenance script: group legacy tasks that were created together.
 *
 * The current tasks table has no batch id for historical rows. This script
 * groups ungrouped tasks that share the same output format and options and
 * whose creation times are within a short window. It only updates
 * tasks.group_id.
 *
 * Usage (stop the server first):
 *   npm run backfill-groups -- --dry-run
 *   npm run backfill-groups -- --apply
 */

import fs from 'fs';
import net from 'net';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import initSqlJs from 'sql.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_PATH = path.join(__dirname, '../data/downloader.db');
const PORT = Number(process.env.PORT) || 3005;

const argv = process.argv.slice(2);
const args = new Set(argv);
const apply = args.has('--apply') && !args.has('--dry-run');
const includeSingles = args.has('--include-singles');

function getArgValue(name, fallback) {
    const index = argv.indexOf(name);
    return index !== -1 && argv[index + 1] ? argv[index + 1] : fallback;
}

const windowSeconds = Math.max(0, Number(getArgValue('--window-seconds', 60)) || 60);

function printHelp() {
    console.log(`
历史任务归组脚本

用法:
  npm run backfill-groups -- --dry-run   预览，不写数据库（默认）
  npm run backfill-groups -- --apply     写入数据库

可选参数:
  --window-seconds <秒>   同一组允许的创建时间跨度，默认 60
  --include-singles       连只有一个任务的分组也写入组 ID（默认跳过）

规则:
  - 只处理 group_id 为空的任务
  - 相同 output_format + options，且创建时间在窗口内的任务归为一组
  - 默认只对任务数 >= 2 的候选组生成组 ID
  - 组 ID 格式: grp_legacy_<12位hash>

注意:
  - 执行前请先停止服务，避免 sql.js 多进程写库互相覆盖
  - --apply 前会自动备份数据库
`);
}

function queryAll(db, sql, params = []) {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
        rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
}

function stableStringify(value) {
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }

    if (value !== null && typeof value === 'object') {
        return `{${Object.keys(value)
            .sort()
            .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
            .join(',')}}`;
    }

    return JSON.stringify(value);
}

function canonicalOptions(rawOptions) {
    let options = rawOptions;

    if (typeof options === 'string') {
        try {
            options = JSON.parse(options);
        } catch {
            return `raw:${rawOptions}`;
        }
    }

    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
        return 'raw:invalid';
    }

    const copy = { ...options };
    // Provenance, not download configuration.
    delete copy.fromSchedule;
    return stableStringify(copy);
}

function toTimestamp(value) {
    if (!value) return null;

    const text = String(value);
    const normalized = text.includes('T')
        ? text
        : `${text.replace(' ', 'T')}Z`;
    const timestamp = Date.parse(normalized);

    return Number.isFinite(timestamp) ? timestamp : null;
}

function isServerRunning() {
    return new Promise(resolve => {
        const socket = net.connect({ host: '127.0.0.1', port: PORT });
        let settled = false;

        const finish = (running) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolve(running);
        };

        socket.setTimeout(500);
        socket.once('connect', () => finish(true));
        socket.once('timeout', () => finish(false));
        socket.once('error', () => finish(false));
    });
}

function backupDatabase() {
    const stamp = new Date()
        .toISOString()
        .replace(/[-:TZ.]/g, '')
        .slice(0, 14);
    const backupPath = `${DB_PATH}.bak-${stamp}`;
    fs.copyFileSync(DB_PATH, backupPath);
    return backupPath;
}

async function main() {
    if (args.has('--help') || args.has('-h')) {
        printHelp();
        return;
    }

    if (!fs.existsSync(DB_PATH)) {
        throw new Error(`数据库不存在: ${DB_PATH}`);
    }

    if (await isServerRunning()) {
        throw new Error('检测到服务正在运行，请先停止服务后再执行归组脚本');
    }

    const SQL = await initSqlJs();
    const db = new SQL.Database(fs.readFileSync(DB_PATH));

    try {
        const columns = queryAll(db, 'PRAGMA table_info(tasks)');
        if (!columns.some(column => column.name === 'group_id')) {
            db.run('ALTER TABLE tasks ADD COLUMN group_id TEXT');
        }
        db.run('CREATE INDEX IF NOT EXISTS idx_tasks_group ON tasks(group_id, created_at)');

        const tasks = queryAll(db, `
      SELECT rowid AS seq, id, url, created_at, output_format, options
      FROM tasks
      WHERE group_id IS NULL
      ORDER BY created_at ASC, rowid ASC
    `);

        const orderedTasks = tasks.map(task => ({
            ...task,
            signature: [
                task.output_format || 'html',
                canonicalOptions(task.options)
            ].join('\u0000'),
            timestamp: toTimestamp(task.created_at)
        }));

        const clusters = [];
        let current = null;

        for (const task of orderedTasks) {
            const startsNewCluster = !current
                || current.signature !== task.signature
                || task.timestamp === null
                || current.lastTimestamp === null
                || task.timestamp - current.lastTimestamp > windowSeconds * 1000;

            if (startsNewCluster) {
                current = {
                    signature: task.signature,
                    tasks: [],
                    lastTimestamp: task.timestamp
                };
                clusters.push(current);
            }

            current.tasks.push(task);
            if (task.timestamp !== null) {
                current.lastTimestamp = task.timestamp;
            }
        }

        const candidates = clusters
            .filter(group => group.tasks.length >= 2 || includeSingles)
            .map(group => {
                const first = group.tasks[0];
                const key = [
                    group.signature,
                    first.created_at || '',
                    first.id
                ].join('\u0000');

                return {
                    key,
                    groupId: `grp_legacy_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 12)}`,
                    tasks: group.tasks
                };
            });

        const groupedTaskCount = candidates.reduce((sum, group) => sum + group.tasks.length, 0);
        const ungroupedSingles = tasks.length - groupedTaskCount;

        if (candidates.length === 0) {
            console.log('没有找到可归组的任务。');
            console.log(`未归组任务: ${tasks.length}`);
            return;
        }

        console.log('候选分组：');
        for (const group of candidates) {
            const sample = group.tasks[0];
            console.log('');
            console.log(`  group_id      = ${group.groupId}`);
            console.log(`  created_at    = ${sample.created_at || '(null)'}`);
            console.log(`  output_format = ${sample.output_format || 'html'}`);
            console.log(`  tasks         = ${group.tasks.length}`);
            console.log(`  示例 URL      = ${sample.url}`);
        }
        console.log('');
        console.log(`时间窗口: ${windowSeconds} 秒`);
        console.log(`包含单任务组: ${includeSingles ? '是' : '否'}`);
        console.log(`候选分组数: ${candidates.length}`);
        console.log(`可归组任务: ${groupedTaskCount}`);
        console.log(`未归组单任务: ${ungroupedSingles}`);

        if (!apply) {
            console.log('');
            console.log('这是 dry-run，未写入数据库。');
            console.log('使用 --apply 写入。');
            return;
        }

        const backupPath = backupDatabase();
        console.log('');
        console.log(`已备份数据库: ${backupPath}`);

        db.run('BEGIN');
        try {
            for (const group of candidates) {
                for (const task of group.tasks) {
                    db.run('UPDATE tasks SET group_id = ? WHERE id = ? AND group_id IS NULL', [
                        group.groupId,
                        task.id
                    ]);
                }
            }
            db.run('COMMIT');
        } catch (error) {
            try { db.run('ROLLBACK'); } catch { }
            throw error;
        }

        const buffer = Buffer.from(db.export());
        fs.writeFileSync(DB_PATH, buffer);

        console.log(`已写入 ${groupedTaskCount} 条任务的 group_id。`);
        console.log('请重新启动服务。');
    } finally {
        db.close();
    }
}

main().catch(error => {
    console.error(`归组失败: ${error.message}`);
    process.exitCode = 1;
});
