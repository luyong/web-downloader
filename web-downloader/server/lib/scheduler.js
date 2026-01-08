import cron from 'node-cron';
import { v4 as uuidv4 } from 'uuid';
import { scheduleDb, taskDb } from './db.js';
import { downloadQueue } from './queue.js';

// Store active cron jobs
const activeJobs = new Map();

/**
 * Initialize scheduler and restore saved schedules
 */
export function initScheduler() {
    try {
        const schedules = scheduleDb.getEnabled();

        for (const schedule of schedules) {
            startSchedule(schedule);
        }

        console.log(`✅ Scheduler initialized with ${schedules.length} active schedules`);
    } catch (error) {
        console.log('⚠️ Scheduler initialization skipped (will init after first schedule)');
    }
}

/**
 * Create a new scheduled task
 */
export function createSchedule(data) {
    const schedule = {
        id: uuidv4(),
        name: data.name || 'Unnamed Schedule',
        cronExpression: data.cronExpression,
        urls: Array.isArray(data.urls) ? data.urls : [data.urls],
        options: data.options || {},
        enabled: data.enabled !== false
    };

    // Validate cron expression
    if (!cron.validate(schedule.cronExpression)) {
        throw new Error(`Invalid cron expression: ${schedule.cronExpression}`);
    }

    scheduleDb.create(schedule);

    if (schedule.enabled) {
        startSchedule(schedule);
    }

    return schedule;
}

/**
 * Start a scheduled job
 */
export function startSchedule(schedule) {
    // Stop existing job if any
    stopSchedule(schedule.id);

    const job = cron.schedule(schedule.cronExpression, async () => {
        console.log(`⏰ Running scheduled task: ${schedule.name}`);

        try {
            // Create download tasks for each URL
            for (const url of schedule.urls) {
                const task = {
                    id: uuidv4(),
                    url,
                    status: 'pending',
                    outputFormat: schedule.options.outputFormat || 'html',
                    options: {
                        ...schedule.options,
                        fromSchedule: schedule.id
                    }
                };

                taskDb.create(task);
                downloadQueue.add(task);
            }

            scheduleDb.addLog(schedule.id, 'success', `Started ${schedule.urls.length} download(s)`);
            scheduleDb.update(schedule.id, { last_run: new Date().toISOString() });
        } catch (error) {
            scheduleDb.addLog(schedule.id, 'error', error.message);
        }
    });

    activeJobs.set(schedule.id, job);
    console.log(`📅 Schedule started: ${schedule.name} (${schedule.cronExpression})`);
}

/**
 * Stop a scheduled job
 */
export function stopSchedule(scheduleId) {
    const job = activeJobs.get(scheduleId);
    if (job) {
        job.stop();
        activeJobs.delete(scheduleId);
    }
}

/**
 * Update a schedule
 */
export function updateSchedule(id, updates) {
    if (updates.cronExpression && !cron.validate(updates.cronExpression)) {
        throw new Error(`Invalid cron expression: ${updates.cronExpression}`);
    }

    const schedule = scheduleDb.update(id, updates);

    // Restart if enabled, stop if disabled
    if (schedule.enabled) {
        startSchedule(schedule);
    } else {
        stopSchedule(id);
    }

    return schedule;
}

/**
 * Delete a schedule
 */
export function deleteSchedule(id) {
    stopSchedule(id);
    return scheduleDb.delete(id);
}

/**
 * Get all schedules
 */
export function getAllSchedules() {
    return scheduleDb.getAll();
}

/**
 * Get schedule by ID
 */
export function getScheduleById(id) {
    return scheduleDb.getById(id);
}

/**
 * Common cron presets
 */
export const cronPresets = {
    everyMinute: '* * * * *',
    every5Minutes: '*/5 * * * *',
    every15Minutes: '*/15 * * * *',
    everyHour: '0 * * * *',
    everyDay: '0 0 * * *',
    everyDayAt2AM: '0 2 * * *',
    everyWeek: '0 0 * * 0',
    everyMonth: '0 0 1 * *'
};
