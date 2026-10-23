import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import apiRouter from './routes/api.js';
import { initDb } from './lib/db.js';
import { initScheduler } from './lib/scheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3005;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from public directory
app.use(express.static(path.join(__dirname, '../public')));

// API routes
app.use('/api', apiRouter);

// Initialize and start server
async function start() {
  try {
    // Initialize database
    await initDb();

    // Initialize scheduler (may fail if no schedules yet, that's ok)
    try {
      initScheduler();
    } catch (e) {
      console.log('⚠️ Scheduler init skipped (no schedules yet)');
    }

    // Start server
    app.listen(PORT, () => {
      console.log(`
╔════════════════════════════════════════════════════════════╗
║       Web Source Code Downloader Server                    ║
║       Running at http://localhost:${PORT}                      ║
╚════════════════════════════════════════════════════════════╝
      `);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

start();

export default app;
