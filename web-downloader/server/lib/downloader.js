import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { staticFetch } from './static-fetcher.js';
import { playwrightFetch } from './playwright-fetcher.js';
import { parseResources } from './resource-parser.js';
import { rewriteLinks, injectTargetUrlMeta } from './link-rewriter.js';
import { formatAsHtml } from './formatters/html-formatter.js';
import { formatAsMhtml } from './formatters/mhtml-formatter.js';
import { formatAsZip } from './formatters/zip-formatter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DOWNLOADS_DIR = path.join(__dirname, '../downloads');

// Ensure downloads directory exists
if (!fs.existsSync(DOWNLOADS_DIR)) {
    fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

export class Downloader {
    constructor() {
        this.browser = null;
    }

    async init() {
        // Browser will be initialized lazily when needed
    }

    /**
     * Download a URL and its resources
     */
    async download(url, options = {}) {
        const {
            useDynamicRendering = true,
            outputFormat = 'html',
            depth = 1,
            timeout = 60000, // Increased default timeout
            headers = {},
            userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            cookies = [],
            proxy = null,
            includeImages = true,
            includeCss = true,
            includeJs = true,
            convertLinks = true,
            onProgress = () => { }
        } = options;

        const taskId = uuidv4();

        // Organize string: downloads/hostname/date/taskId
        let hostname = 'unknown';
        try {
            hostname = new URL(url).hostname;
        } catch { }
        const safeHostname = this.sanitizeFilename(hostname);
        const dateStr = new Date().toISOString().split('T')[0]; // YYYY-MM-DD

        const taskDir = path.join(DOWNLOADS_DIR, safeHostname, dateStr, taskId);
        fs.mkdirSync(taskDir, { recursive: true });

        try {
            onProgress(5);
            console.log(`🌐 开始下载: ${url}`);

            // Fetch main page
            let pageData;
            const fetchOptions = {
                timeout,
                headers: { 'User-Agent': userAgent, ...headers },
                cookies,
                proxy
            };

            if (useDynamicRendering) {
                try {
                    console.log('🎭 使用 Playwright 动态渲染模式');
                    pageData = await playwrightFetch(url, fetchOptions);
                } catch (playwrightError) {
                    console.log(`⚠️ 动态渲染失败: ${playwrightError.message}`);
                    console.log('🔄 回退到静态获取模式...');
                    try {
                        pageData = await staticFetch(url, fetchOptions);
                        console.log('✅ 静态获取成功');
                    } catch (staticError) {
                        // Both failed, throw a combined error
                        throw new Error(`下载失败 - 动态渲染: ${playwrightError.message.split('\\n')[0]}; 静态获取: ${staticError.message}`);
                    }
                }
            } else {
                console.log('📄 使用静态获取模式');
                pageData = await staticFetch(url, fetchOptions);
            }

            onProgress(20);

            // Parse resources from HTML
            const resources = await parseResources(pageData.html, url, {
                includeImages,
                includeCss,
                includeJs,
                depth
            });

            onProgress(30);

            // Download all resources
            const downloadedResources = [];
            const totalResources = resources.length;
            let downloadedCount = 0;

            for (const resource of resources) {
                try {
                    const resourceData = await staticFetch(resource.url, {
                        timeout: 15000,
                        headers: { 'User-Agent': userAgent, ...headers }
                    });

                    downloadedResources.push({
                        ...resource,
                        content: resourceData.content,
                        contentType: resourceData.contentType
                    });
                } catch (error) {
                    console.warn(`Failed to download resource: ${resource.url}`);
                }

                downloadedCount++;
                const progress = 30 + Math.floor((downloadedCount / totalResources) * 50);
                onProgress(Math.min(progress, 80));
            }

            onProgress(85);

            // Rewrite links to absolute URLs if requested
            let finalHtml = pageData.html;
            if (convertLinks) {
                finalHtml = rewriteLinks(finalHtml, url);
            }

            // 标记原始下载地址，便于归档/离线页面自描述
            finalHtml = injectTargetUrlMeta(finalHtml, url);

            onProgress(90);

            // Format output based on requested format
            let outputPath;
            const baseFilename = this.sanitizeFilename(new URL(url).hostname);

            switch (outputFormat) {
                case 'mhtml':
                    outputPath = await formatAsMhtml(taskDir, baseFilename, finalHtml, downloadedResources, url);
                    break;
                case 'zip':
                    outputPath = await formatAsZip(taskDir, baseFilename, finalHtml, downloadedResources, url);
                    break;
                case 'html':
                default:
                    outputPath = await formatAsHtml(taskDir, baseFilename, finalHtml, downloadedResources, url);
                    break;
            }

            onProgress(100);

            return {
                success: true,
                outputPath,
                resourceCount: downloadedResources.length,
                url
            };
        } catch (error) {
            // Cleanup on failure
            try {
                fs.rmSync(taskDir, { recursive: true, force: true });
            } catch { }
            throw error;
        }
    }

    /**
     * Sanitize filename for file system
     */
    sanitizeFilename(name) {
        return name.replace(/[<>:"/\\|?*]/g, '_').substring(0, 50);
    }

    /**
     * Close browser and cleanup
     */
    async close() {
        // Playwright browser cleanup handled in playwright-fetcher
    }
}
