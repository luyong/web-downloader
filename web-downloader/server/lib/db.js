import initSqlJs from 'sql.js';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const dbPath = path.join(__dirname, '../data/downloader.db');
let db = null;

/**
 * Initialize database and create tables
 */
export async function initDb() {
    // Ensure data directory exists
    const dataDir = path.dirname(dbPath);
    if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
    }

    const SQL = await initSqlJs();

    // Load existing database or create new one
    if (fs.existsSync(dbPath)) {
        const buffer = fs.readFileSync(dbPath);
        db = new SQL.Database(buffer);
    } else {
        db = new SQL.Database();
    }

    // Create tasks table
    db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      progress INTEGER DEFAULT 0,
      output_format TEXT DEFAULT 'html',
      output_path TEXT,
      error TEXT,
      options TEXT,
      group_id TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      completed_at TEXT
    )
  `);

    // Create resources table
    db.run(`
    CREATE TABLE IF NOT EXISTS resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      url TEXT NOT NULL,
      type TEXT,
      local_path TEXT,
      size INTEGER,
      status TEXT DEFAULT 'pending',
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
  `);

    // Create schedules table
    db.run(`
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cron_expression TEXT NOT NULL,
      urls TEXT NOT NULL,
      options TEXT,
      enabled INTEGER DEFAULT 1,
      last_run TEXT,
      next_run TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

    // Create schedule_logs table
    db.run(`
    CREATE TABLE IF NOT EXISTS schedule_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id TEXT NOT NULL,
      run_at TEXT DEFAULT (datetime('now')),
      status TEXT,
      message TEXT,
      FOREIGN KEY (schedule_id) REFERENCES schedules(id) ON DELETE CASCADE
    )
  `);

    // Lightweight migration: batch group id on tasks
    const taskColumns = queryAll('PRAGMA table_info(tasks)');
    if (!taskColumns.some(column => column.name === 'group_id')) {
        db.run('ALTER TABLE tasks ADD COLUMN group_id TEXT');
    }
    db.run(`
    CREATE INDEX IF NOT EXISTS idx_tasks_group
    ON tasks(group_id, created_at)
  `);

    saveDb();
    console.log('✅ Database initialized');
    return db;
}

/**
 * Save database to file
 */
function saveDb() {
    if (db) {
        const data = db.export();
        const buffer = Buffer.from(data);
        fs.writeFileSync(dbPath, buffer);
    }
}

/**
 * Get database instance
 */
export function getDb() {
    if (!db) {
        throw new Error('Database not initialized. Call initDb() first.');
    }
    return db;
}

// Helper to run a query and get results as objects
function queryAll(sql, params = []) {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const results = [];
    while (stmt.step()) {
        results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
}

function queryOne(sql, params = []) {
    const results = queryAll(sql, params);
    return results.length > 0 ? results[0] : null;
}

function runSql(sql, params = []) {
    db.run(sql, params);
    saveDb();
}

// Task operations
export const taskDb = {
    create(task) {
        runSql(`
      INSERT INTO tasks (id, url, status, output_format, options, group_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
            task.id,
            task.url,
            task.status || 'pending',
            task.outputFormat || 'html',
            JSON.stringify(task.options || {}),
            task.groupId || null
        ]);
        return this.getById(task.id);
    },

    getById(id) {
        const row = queryOne('SELECT * FROM tasks WHERE id = ?', [id]);
        if (row && row.options) {
            try { row.options = JSON.parse(row.options); } catch { }
        }
        return row;
    },

    getAll(limit = 100) {
        const rows = queryAll('SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?', [limit]);
        return rows.map(row => {
            if (row.options) {
                try { row.options = JSON.parse(row.options); } catch { }
            }
            return row;
        });
    },

    getGroups(limit = 50, offset = 0) {
        const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));
        const safeOffset = Math.max(0, Number(offset) || 0);
        return queryAll(`
      SELECT
        group_id,
        MIN(created_at) AS created_at,
        COUNT(*) AS task_count,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN status IN ('pending', 'running') THEN 1 ELSE 0 END) AS active
      FROM tasks
      WHERE group_id IS NOT NULL
      GROUP BY group_id
      ORDER BY MIN(created_at) DESC
      LIMIT ? OFFSET ?
    `, [safeLimit, safeOffset]);
    },

    getUngroupedCount() {
        const row = queryOne('SELECT COUNT(*) AS count FROM tasks WHERE group_id IS NULL');
        return row ? row.count : 0;
    },

    getByGroup(groupId) {
        const rows = queryAll(`
      SELECT * FROM tasks
      WHERE group_id = ?
      ORDER BY created_at ASC, rowid ASC
    `, [groupId]);

        return rows.map(row => {
            if (row.options) {
                try { row.options = JSON.parse(row.options); } catch { }
            }
            return row;
        });
    },

    update(id, updates) {
        const fields = [];
        const values = [];

        for (const [key, value] of Object.entries(updates)) {
            if (key === 'options') {
                fields.push('options = ?');
                values.push(JSON.stringify(value));
            } else {
                fields.push(`${key} = ?`);
                values.push(value);
            }
        }

        fields.push("updated_at = datetime('now')");
        values.push(id);

        runSql(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, values);
        return this.getById(id);
    },

    delete(id) {
        runSql('DELETE FROM tasks WHERE id = ?', [id]);
        return { changes: 1 };
    },

    getPending() {
        const rows = queryAll("SELECT * FROM tasks WHERE status IN ('pending', 'running') ORDER BY created_at ASC");
        return rows.map(row => {
            if (row.options) {
                try { row.options = JSON.parse(row.options); } catch { }
            }
            return row;
        });
    }
};

// Schedule operations
export const scheduleDb = {
    create(schedule) {
        runSql(`
      INSERT INTO schedules (id, name, cron_expression, urls, options, enabled)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
            schedule.id,
            schedule.name,
            schedule.cronExpression,
            JSON.stringify(schedule.urls),
            JSON.stringify(schedule.options || {}),
            schedule.enabled ? 1 : 0
        ]);
        return this.getById(schedule.id);
    },

    getById(id) {
        const row = queryOne('SELECT * FROM schedules WHERE id = ?', [id]);
        if (row) {
            try { row.urls = JSON.parse(row.urls); } catch { row.urls = []; }
            try { row.options = JSON.parse(row.options); } catch { row.options = {}; }
            row.enabled = !!row.enabled;
        }
        return row;
    },

    getAll() {
        const rows = queryAll('SELECT * FROM schedules ORDER BY created_at DESC');
        return rows.map(row => {
            try { row.urls = JSON.parse(row.urls); } catch { row.urls = []; }
            try { row.options = JSON.parse(row.options); } catch { row.options = {}; }
            row.enabled = !!row.enabled;
            return row;
        });
    },

    getEnabled() {
        const rows = queryAll('SELECT * FROM schedules WHERE enabled = 1');
        return rows.map(row => {
            try { row.urls = JSON.parse(row.urls); } catch { row.urls = []; }
            try { row.options = JSON.parse(row.options); } catch { row.options = {}; }
            row.enabled = true;
            return row;
        });
    },

    update(id, updates) {
        const fields = [];
        const values = [];

        for (const [key, value] of Object.entries(updates)) {
            if (key === 'urls' || key === 'options') {
                fields.push(`${key} = ?`);
                values.push(JSON.stringify(value));
            } else if (key === 'enabled') {
                fields.push('enabled = ?');
                values.push(value ? 1 : 0);
            } else if (key === 'cronExpression') {
                fields.push('cron_expression = ?');
                values.push(value);
            } else {
                fields.push(`${key} = ?`);
                values.push(value);
            }
        }

        values.push(id);
        runSql(`UPDATE schedules SET ${fields.join(', ')} WHERE id = ?`, values);
        return this.getById(id);
    },

    delete(id) {
        runSql('DELETE FROM schedules WHERE id = ?', [id]);
        return { changes: 1 };
    },

    addLog(scheduleId, status, message) {
        runSql(`
      INSERT INTO schedule_logs (schedule_id, status, message)
      VALUES (?, ?, ?)
    `, [scheduleId, status, message]);
    },

    getLogs(scheduleId, limit = 20) {
        return queryAll(`
      SELECT * FROM schedule_logs WHERE schedule_id = ?
      ORDER BY run_at DESC LIMIT ?
    `, [scheduleId, limit]);
    }
};
