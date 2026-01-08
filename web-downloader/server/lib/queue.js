import { EventEmitter } from 'events';
import { taskDb } from './db.js';
import { Downloader } from './downloader.js';

class DownloadQueue extends EventEmitter {
    constructor() {
        super();
        this.queue = [];
        this.running = new Map();
        this.maxConcurrent = 3;
        this.downloader = null;
    }

    /**
     * Initialize queue and restore pending tasks
     */
    async init() {
        this.downloader = new Downloader();
        await this.downloader.init();

        // Restore pending tasks from database
        const pending = taskDb.getPending();
        for (const task of pending) {
            if (task.status === 'running') {
                // Reset running tasks to pending
                taskDb.update(task.id, { status: 'pending', progress: 0 });
                task.status = 'pending';
            }
            this.queue.push(task);
        }

        console.log(`✅ Download queue initialized with ${this.queue.length} pending tasks`);
        this.processQueue();
    }

    /**
     * Add a task to the queue
     */
    add(task) {
        this.queue.push(task);
        this.emit('taskAdded', task);
        this.processQueue();
        return task;
    }

    /**
     * Process the queue
     */
    async processQueue() {
        while (this.running.size < this.maxConcurrent && this.queue.length > 0) {
            const task = this.queue.shift();
            if (task) {
                this.running.set(task.id, task);
                this.executeTask(task);
            }
        }
    }

    /**
     * Execute a download task
     */
    async executeTask(task) {
        try {
            taskDb.update(task.id, { status: 'running', progress: 0 });
            this.emit('taskStarted', task);

            const result = await this.downloader.download(task.url, {
                ...task.options,
                outputFormat: task.output_format || task.outputFormat,
                onProgress: (progress) => {
                    taskDb.update(task.id, { progress });
                    this.emit('taskProgress', { ...task, progress });
                }
            });

            taskDb.update(task.id, {
                status: 'completed',
                progress: 100,
                output_path: result.outputPath,
                completed_at: new Date().toISOString()
            });

            this.emit('taskCompleted', { ...task, ...result });
        } catch (error) {
            taskDb.update(task.id, {
                status: 'failed',
                error: error.message
            });
            this.emit('taskFailed', { ...task, error: error.message });
        } finally {
            this.running.delete(task.id);
            this.processQueue();
        }
    }

    /**
     * Retry a failed task
     */
    retry(taskId) {
        const task = taskDb.getById(taskId);
        if (task && task.status === 'failed') {
            taskDb.update(taskId, { status: 'pending', error: null, progress: 0 });
            this.add({ ...task, status: 'pending' });
            return true;
        }
        return false;
    }

    /**
     * Cancel a task
     */
    cancel(taskId) {
        // Remove from queue if pending
        const queueIndex = this.queue.findIndex(t => t.id === taskId);
        if (queueIndex !== -1) {
            this.queue.splice(queueIndex, 1);
            taskDb.update(taskId, { status: 'cancelled' });
            return true;
        }
        return false;
    }

    /**
     * Get queue status
     */
    getStatus() {
        return {
            queued: this.queue.length,
            running: this.running.size,
            maxConcurrent: this.maxConcurrent
        };
    }

    /**
     * Set max concurrent downloads
     */
    setMaxConcurrent(max) {
        this.maxConcurrent = Math.max(1, Math.min(10, max));
        this.processQueue();
    }

    /**
     * Shutdown queue
     */
    async shutdown() {
        if (this.downloader) {
            await this.downloader.close();
        }
    }
}

// Singleton instance
export const downloadQueue = new DownloadQueue();
