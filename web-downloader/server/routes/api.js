import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { taskDb, scheduleDb } from '../lib/db.js';
import { downloadQueue } from '../lib/queue.js';
import { buildTaskTemplate } from '../lib/task-template.js';
import { createSchedule, updateSchedule, deleteSchedule, getAllSchedules, getScheduleById, cronPresets } from '../lib/scheduler.js';

const router = express.Router();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DOWNLOADS_DIR = path.join(__dirname, '../downloads');

// Initialize queue when first API request comes in
let queueInitialized = false;
async function ensureQueueInitialized() {
    if (!queueInitialized) {
        await downloadQueue.init();
        queueInitialized = true;
    }
}

function createGroupId() {
    return `grp_${Date.now().toString(36)}_${uuidv4().slice(0, 8)}`;
}

function parseNonNegativeInt(value, fallback) {
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

// =====================
// Download Task APIs
// =====================

/**
 * POST /api/download - Create a new download task
 */
router.post('/download', async (req, res) => {
    try {
        await ensureQueueInitialized();

        const { url, urls, options = {}, batch = false } = req.body;

        // Support single URL or array of URLs
        const urlList = urls || (url ? [url] : []);

        if (urlList.length === 0) {
            return res.status(400).json({ error: 'No URL provided' });
        }

        // Only batch requests get a group id. A single task stays ungrouped.
        const isBatch = batch === true || urlList.length > 1;
        const groupId = isBatch ? createGroupId() : null;
        const tasks = [];

        for (const targetUrl of urlList) {
            // Validate URL
            try {
                new URL(targetUrl);
            } catch {
                continue; // Skip invalid URLs
            }

            const task = {
                id: uuidv4(),
                url: targetUrl,
                groupId,
                status: 'pending',
                outputFormat: options.outputFormat || 'html',
                options: {
                    useDynamicRendering: options.useDynamicRendering !== false,
                    timeout: options.timeout || 30000,
                    headers: options.headers || {},
                    userAgent: options.userAgent,
                    cookies: options.cookies || [],
                    proxy: options.proxy,
                    includeImages: options.includeImages !== false,
                    includeCss: options.includeCss !== false,
                    includeJs: options.includeJs !== false,
                    convertLinks: options.convertLinks !== false,
                    depth: options.depth || 1
                }
            };

            taskDb.create(task);
            downloadQueue.add(task);
            tasks.push(task);
        }

        res.json({
            success: true,
            groupId: tasks.length > 0 ? groupId : null,
            message: `Created ${tasks.length} download task(s)`,
            tasks
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/tasks - Get all tasks
 */
router.get('/tasks', (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 100;
        const tasks = taskDb.getAll(limit);
        const queueStatus = downloadQueue.getStatus();

        res.json({
            tasks,
            queue: queueStatus
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/groups - Get batch groups
 */
router.get('/groups', (req, res) => {
    try {
        const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
        const offset = parseNonNegativeInt(req.query.offset, 0);
        const groups = taskDb.getGroups(limit, offset).map(row => ({
            groupId: row.group_id,
            createdAt: row.created_at,
            taskCount: row.task_count,
            completed: row.completed || 0,
            failed: row.failed || 0,
            active: row.active || 0
        }));

        res.json({
            groups,
            ungroupedCount: taskDb.getUngroupedCount()
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/groups/:groupId/template - Build a download template from a group
 *
 * Read-only: does not create tasks, enqueue downloads, or touch the database.
 */
router.get('/groups/:groupId/template', (req, res) => {
    try {
        const { groupId } = req.params;

        if (!/^grp_[A-Za-z0-9_-]{1,100}$/.test(groupId)) {
            return res.status(400).json({ error: 'Invalid group id' });
        }

        const tasks = taskDb.getByGroup(groupId);
        if (tasks.length === 0) {
            return res.status(404).json({ error: 'Group not found' });
        }

        const includeAdvanced = req.query.includeAdvanced === 'true'
            || req.query.includeAdvanced === '1';
        const result = buildTaskTemplate(tasks, { includeAdvanced });

        if (!result.ok) {
            const payload = {
                error: result.error,
                code: result.code
            };
            if (result.groups) payload.groups = result.groups;
            if (result.taskId) payload.taskId = result.taskId;
            return res.status(result.status || 400).json(payload);
        }

        res.json({
            success: true,
            ...result.template
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/tasks/:id - Get a specific task
 */
router.get('/tasks/:id', (req, res) => {
    try {
        const task = taskDb.getById(req.params.id);
        if (!task) {
            return res.status(404).json({ error: 'Task not found' });
        }
        res.json(task);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * POST /api/tasks/:id/retry - Retry a failed task
 */
router.post('/tasks/:id/retry', async (req, res) => {
    try {
        await ensureQueueInitialized();

        const success = downloadQueue.retry(req.params.id);
        if (success) {
            res.json({ success: true, message: 'Task queued for retry' });
        } else {
            res.status(400).json({ error: 'Task cannot be retried' });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * DELETE /api/tasks/:id - Delete a task
 */
router.delete('/tasks/:id', (req, res) => {
    try {
        const task = taskDb.getById(req.params.id);
        if (!task) {
            return res.status(404).json({ error: 'Task not found' });
        }

        // Cancel if in queue
        downloadQueue.cancel(req.params.id);

        // Delete from database
        taskDb.delete(req.params.id);

        // Delete output files if they exist
        if (task.output_path && fs.existsSync(task.output_path)) {
            try {
                fs.rmSync(task.output_path, { recursive: true, force: true });
            } catch { }
        }

        res.json({ success: true, message: 'Task deleted' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/download/:id - Download the output file
 */
router.get('/download/:id', (req, res) => {
    try {
        const task = taskDb.getById(req.params.id);
        if (!task) {
            return res.status(404).json({ error: 'Task not found' });
        }

        if (task.status !== 'completed' || !task.output_path) {
            return res.status(400).json({ error: 'Download not ready' });
        }

        if (!fs.existsSync(task.output_path)) {
            return res.status(404).json({ error: 'Output file not found' });
        }

        const stat = fs.statSync(task.output_path);

        if (stat.isDirectory()) {
            // For HTML format (folder), create a zip on the fly
            res.status(400).json({ error: 'Please download as ZIP format for folders' });
        } else {
            // For MHTML or ZIP, send file directly
            const filename = path.basename(task.output_path);
            res.download(task.output_path, filename);
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// =====================
// Schedule APIs
// =====================

/**
 * POST /api/schedules - Create a new schedule
 */
router.post('/schedules', (req, res) => {
    try {
        const { name, cronExpression, urls, options, enabled } = req.body;

        if (!cronExpression) {
            return res.status(400).json({ error: 'Cron expression is required' });
        }

        if (!urls || (Array.isArray(urls) && urls.length === 0)) {
            return res.status(400).json({ error: 'At least one URL is required' });
        }

        const schedule = createSchedule({
            name,
            cronExpression,
            urls: Array.isArray(urls) ? urls : [urls],
            options: options || {},
            enabled: enabled !== false
        });

        res.json({ success: true, schedule });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

/**
 * GET /api/schedules - Get all schedules
 */
router.get('/schedules', (req, res) => {
    try {
        const schedules = getAllSchedules();
        res.json({ schedules, presets: cronPresets });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/schedules/:id - Get a specific schedule
 */
router.get('/schedules/:id', (req, res) => {
    try {
        const schedule = getScheduleById(req.params.id);
        if (!schedule) {
            return res.status(404).json({ error: 'Schedule not found' });
        }
        res.json(schedule);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * PUT /api/schedules/:id - Update a schedule
 */
router.put('/schedules/:id', (req, res) => {
    try {
        const { name, cronExpression, urls, options, enabled } = req.body;
        const updates = {};

        if (name !== undefined) updates.name = name;
        if (cronExpression !== undefined) updates.cronExpression = cronExpression;
        if (urls !== undefined) updates.urls = Array.isArray(urls) ? urls : [urls];
        if (options !== undefined) updates.options = options;
        if (enabled !== undefined) updates.enabled = enabled;

        const schedule = updateSchedule(req.params.id, updates);
        res.json({ success: true, schedule });
    } catch (error) {
        res.status(400).json({ error: error.message });
    }
});

/**
 * DELETE /api/schedules/:id - Delete a schedule
 */
router.delete('/schedules/:id', (req, res) => {
    try {
        deleteSchedule(req.params.id);
        res.json({ success: true, message: 'Schedule deleted' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * GET /api/schedules/:id/logs - Get schedule execution logs
 */
router.get('/schedules/:id/logs', (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 20;
        const logs = scheduleDb.getLogs(req.params.id, limit);
        res.json({ logs });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// =====================
// Settings API
// =====================

/**
 * GET /api/settings - Get current settings
 */
router.get('/settings', (req, res) => {
    res.json({
        maxConcurrent: downloadQueue.maxConcurrent,
        cronPresets
    });
});

/**
 * PUT /api/settings - Update settings
 */
router.put('/settings', (req, res) => {
    try {
        const { maxConcurrent } = req.body;

        if (maxConcurrent !== undefined) {
            downloadQueue.setMaxConcurrent(maxConcurrent);
        }

        res.json({
            success: true,
            maxConcurrent: downloadQueue.maxConcurrent
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

export default router;
