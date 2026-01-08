import fs from 'fs';
import path from 'path';
import mime from 'mime-types';

/**
 * Format download as HTML files in a folder
 */
export async function formatAsHtml(taskDir, baseFilename, html, resources, sourceUrl) {
    const outputDir = path.join(taskDir, baseFilename);
    const assetsDir = path.join(outputDir, 'assets');

    fs.mkdirSync(outputDir, { recursive: true });
    fs.mkdirSync(assetsDir, { recursive: true });

    // Create a map of old URLs to new local paths
    const urlMap = new Map();

    // Save resources
    for (const resource of resources) {
        try {
            const ext = getExtension(resource.url, resource.contentType);
            const filename = sanitizeFilename(getFilename(resource.url)) + ext;
            const localPath = path.join(assetsDir, filename);
            const relativePath = `assets/${filename}`;

            if (resource.content) {
                fs.writeFileSync(localPath, resource.content);
                urlMap.set(resource.url, relativePath);
            }
        } catch (error) {
            console.warn(`Failed to save resource: ${resource.url}`);
        }
    }

    // Replace URLs in HTML with local paths
    let localHtml = html;
    for (const [originalUrl, localPath] of urlMap) {
        // Escape special regex characters in URL
        const escapedUrl = originalUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escapedUrl, 'g');
        localHtml = localHtml.replace(regex, localPath);
    }

    // Save main HTML file
    const htmlPath = path.join(outputDir, 'index.html');
    fs.writeFileSync(htmlPath, localHtml, 'utf-8');

    // Create info file
    const infoPath = path.join(outputDir, 'download-info.json');
    fs.writeFileSync(infoPath, JSON.stringify({
        sourceUrl,
        downloadedAt: new Date().toISOString(),
        resourceCount: resources.length
    }, null, 2));

    return outputDir;
}

/**
 * Get filename from URL
 */
function getFilename(url) {
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        const filename = path.basename(pathname) || 'resource';
        return filename.split('?')[0].split('#')[0];
    } catch {
        return 'resource';
    }
}

/**
 * Get file extension from URL or content type
 */
function getExtension(url, contentType) {
    // Try to get from URL
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        const ext = path.extname(pathname).split('?')[0];
        if (ext && ext.length > 0 && ext.length < 10) {
            return ext;
        }
    } catch { }

    // Try to get from content type
    if (contentType) {
        const ext = mime.extension(contentType.split(';')[0]);
        if (ext) {
            return '.' + ext;
        }
    }

    return '';
}

/**
 * Sanitize filename for file system
 */
function sanitizeFilename(name) {
    return name
        .replace(/[<>:"/\\|?*]/g, '_')
        .replace(/\s+/g, '_')
        .substring(0, 100);
}
